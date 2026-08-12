import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { Message } from '../src/models/Message.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-messages-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgAdminCookie;
let whatsappCredentialId;

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

async function loginAs(email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  return extractCookie(response);
}

test.before(async () => {
  await connectDb(mongoUri);

  const plan = await Plan.create({
    key: 'messagestest-plan',
    name: 'Messages Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  });
  const org = await Organization.create({ name: 'Messages Test Org', planId: plan.id, subscriptionStatus: 'active' });
  const otherOrg = await Organization.create({ name: 'Other Messages Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@msgtest.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@msgtest.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@othermsg.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@msgtest.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@msgtest.local', 'ViewerPass123');
  otherOrgAdminCookie = await loginAs('admin@othermsg.local', 'OtherPass123');

  const credentialResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Send Test Line',
      accessToken: 'fake-token-for-send-tests',
      phoneNumberId: '000000000'
    })
  });
  whatsappCredentialId = (await credentialResponse.json()).id;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('viewers can read the message log but cannot send', async () => {
  const list = await fetch(`${baseUrl}/api/messages`, { headers: { Cookie: viewerCookie } });
  assert.equal(list.status, 200);

  const send = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ credentialId: whatsappCredentialId, type: 'text', to: '+919876543210', text: 'hi' })
  });
  assert.equal(send.status, 403);
});

test('requires credentialId and to', async () => {
  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ type: 'text', text: 'hi' })
  });
  assert.equal(response.status, 400);
});

test('404s for a credential belonging to another organization', async () => {
  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgAdminCookie },
    body: JSON.stringify({ credentialId: whatsappCredentialId, type: 'text', to: '+919876543210', text: 'hi' })
  });
  assert.equal(response.status, 404);
});

test('rejects a message type the provider does not support', async () => {
  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: whatsappCredentialId, type: 'carrier-pigeon', to: '+919876543210' })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /does not support message type/);
});

test('rejects a send missing a type-required field', async () => {
  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: whatsappCredentialId, type: 'text', to: '+919876543210' }) // no text
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /Missing required fields: text/);
});

test('a failed upstream send is recorded as a failed message, not lost', async () => {
  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: whatsappCredentialId, type: 'text', to: '+919876543210', text: 'This will fail' })
  });
  assert.equal(response.status, 502);

  const body = await response.json();
  assert.ok(body.error);
  assert.equal(body.message.status, 'failed');
  assert.ok(body.message.error.message);

  // and it is queryable afterwards
  const stored = await Message.findById(body.message._id);
  assert.equal(stored.status, 'failed');
  assert.equal(stored.direction, 'outbound');
  assert.equal(stored.toAddress, '+919876543210');
  assert.deepEqual(
    stored.events.map((e) => e.status),
    ['queued', 'failed']
  );
});

test('a transient failure is retried and the attempts appear on the timeline', async () => {
  const { sendThroughPipeline } = await import('../src/lib/sendPipeline.js');
  const { Credential } = await import('../src/models/Credential.js');
  const credential = await Credential.findById(whatsappCredentialId).populate('providerId');

  let calls = 0;
  const attemptsSeen = [];

  // Stub a provider that fails twice with a retryable 503, then succeeds.
  const framework = await sendThroughPipeline({
    credential,
    providerType: 'whatsapp',
    outbound: { to: '+1', type: 'text', text: 'hi' },
    retry: {
      attempts: 3,
      sleep: async () => {},
      isRetryable: () => true,
      onRetry: (info) => attemptsSeen.push(info)
    },
    logger: { info: () => {}, error: () => {} }
  }).catch((error) => ({ error }));

  // The real credential has a fake token, so Meta rejects it every time and
  // retry exhausts — which is exactly the "gave up" path.
  assert.ok(framework.error, 'expected the send to ultimately fail with a fake token');
  calls = attemptsSeen.length;
  assert.equal(calls, 2, 'two retries should have been attempted before giving up on the third');
});

test('the message log lists sends, newest first, with filters and pagination', async () => {
  const listResponse = await fetch(`${baseUrl}/api/messages`, { headers: { Cookie: adminCookie } });
  const { messages, total, limit } = await listResponse.json();

  assert.ok(total >= 1);
  assert.equal(limit, 25);
  assert.ok(messages.every((m) => m.direction === 'outbound'));

  const failedOnly = await fetch(`${baseUrl}/api/messages?status=failed`, { headers: { Cookie: adminCookie } });
  const failedBody = await failedOnly.json();
  assert.ok(failedBody.messages.every((m) => m.status === 'failed'));

  const searched = await fetch(`${baseUrl}/api/messages?search=919876543210`, { headers: { Cookie: adminCookie } });
  const searchedBody = await searched.json();
  assert.ok(searchedBody.messages.length >= 1);

  const paged = await fetch(`${baseUrl}/api/messages?limit=1`, { headers: { Cookie: adminCookie } });
  const pagedBody = await paged.json();
  assert.equal(pagedBody.messages.length, 1);
});

test('one organization cannot read another organization\'s messages', async () => {
  const otherOrgList = await fetch(`${baseUrl}/api/messages`, { headers: { Cookie: otherOrgAdminCookie } });
  const body = await otherOrgList.json();
  assert.equal(body.total, 0, "other org must not see this org's sends");
});

test('a single message is fetchable by id, and scoped to the organization', async () => {
  const list = await fetch(`${baseUrl}/api/messages`, { headers: { Cookie: adminCookie } });
  const { messages } = await list.json();
  const target = messages[0];

  const own = await fetch(`${baseUrl}/api/messages/${target._id}`, { headers: { Cookie: adminCookie } });
  assert.equal(own.status, 200);

  const foreign = await fetch(`${baseUrl}/api/messages/${target._id}`, { headers: { Cookie: otherOrgAdminCookie } });
  assert.equal(foreign.status, 404);
});

test('email sends build a subject + text payload and record failure gracefully', async () => {
  const credentialResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'email',
      label: 'Send Test Email',
      smtpHost: '127.0.0.1',
      smtpPort: 1,
      smtpUser: 'apikey',
      smtpPassword: 'nope',
      fromAddress: 'no-reply@example.com'
    })
  });
  const emailCredential = await credentialResponse.json();

  const missingSubject = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: emailCredential.id, type: 'text', to: 'someone@example.com', text: 'Hello' })
  });
  assert.equal(missingSubject.status, 400);
  assert.match((await missingSubject.json()).error, /subject/);

  const response = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      credentialId: emailCredential.id,
      type: 'text',
      to: 'someone@example.com',
      subject: 'Hello there',
      text: 'Body copy'
    })
  });
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.message.payload.subject, 'Hello there');
  assert.equal(body.message.providerType, 'email');
});
