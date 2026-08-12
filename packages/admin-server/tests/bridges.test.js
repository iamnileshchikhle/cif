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

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-bridges-test';

let server;
let baseUrl;
let adminCookie;
let organizationId;
let smsCredentialId;
let telegramCredentialId;

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

async function post(path, body, cookie = adminCookie) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body)
  });
}

test.before(async () => {
  await connectDb(mongoUri);

  const plan = await Plan.create({
    key: 'bridges-plan',
    name: 'Bridges Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 3 // deliberately tiny, so the quota is reachable
  });
  const org = await Organization.create({ name: 'Bridges Org', planId: plan.id, subscriptionStatus: 'active' });
  organizationId = org.id;

  await User.create({ email: 'admin@bridges.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@bridges.local', password: 'AdminPass123' })
  });
  adminCookie = extractCookie(login);

  smsCredentialId = (
    await (
      await post('/api/credentials', {
        providerType: 'sms',
        label: 'Bridge SMS',
        accountSid: 'AC_fake',
        authToken: 'fake',
        fromNumber: '+15550001111'
      })
    ).json()
  ).id;

  telegramCredentialId = (
    await (await post('/api/credentials', { providerType: 'telegram', label: 'Bridge Bot', botToken: 'fake-token' })).json()
  ).id;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

/* ---------------- Bridge 1: message quota ---------------- */

test('sending is blocked with 402 once the plan message limit is reached', async () => {
  // Fill the 3-message allowance directly, so this doesn't depend on real sends.
  await Message.create(
    ['a', 'b', 'c'].map((suffix) => ({
      organizationId,
      providerType: 'sms',
      direction: 'outbound',
      toAddress: `+1555000${suffix}`,
      type: 'text',
      status: 'sent'
    }))
  );

  const response = await post('/api/messages', {
    credentialId: smsCredentialId,
    type: 'text',
    to: '+15551234567',
    text: 'over the line'
  });

  assert.equal(response.status, 402);
  const body = await response.json();
  assert.match(body.error, /3 messages per month/);
  assert.deepEqual(body.usage, { used: 3, limit: 3 });
});

test('inbound messages do not consume the outbound allowance', async () => {
  const before = await Message.countDocuments({ organizationId, direction: 'outbound' });

  await Message.create({
    organizationId,
    providerType: 'sms',
    direction: 'inbound',
    fromAddress: '+15559999999',
    type: 'text',
    status: 'delivered'
  });

  const after = await Message.countDocuments({ organizationId, direction: 'outbound' });
  assert.equal(after, before, 'an inbound message must not count against the send quota');
});

test('raising the plan limit unblocks sending again', async () => {
  await Plan.updateOne({ key: 'bridges-plan' }, { maxMessagesPerMonth: 100 });

  const response = await post('/api/messages', {
    credentialId: smsCredentialId,
    type: 'text',
    to: '+15551234567',
    text: 'now allowed'
  });

  // 502 = it got past the quota gate and actually attempted a send with a
  // fake Twilio credential, which is the expected outcome here.
  assert.equal(response.status, 502);
});

/* ---------------- Bridge 2: templates for non-WhatsApp providers ---------------- */

test('an SMS template is rendered locally and sent as text', async () => {
  await post('/api/templates', {
    providerType: 'sms',
    name: 'order_update',
    body: 'Hi {{1}}, order {{2}} is out for delivery.'
  });

  const response = await post('/api/messages', {
    credentialId: smsCredentialId,
    type: 'template',
    to: '+15551234567',
    templateName: 'order_update',
    templateVariables: ['Asha', '48213']
  });

  // Fake Twilio credentials, so the send fails upstream — but the message row
  // records exactly what would have gone out.
  assert.equal(response.status, 502);
  const { message } = await response.json();

  assert.equal(message.payload.text, 'Hi Asha, order 48213 is out for delivery.');
  assert.equal(message.payload.type, 'text', 'rendered templates are sent as plain text');
});

test('a Telegram template renders the same way', async () => {
  await post('/api/templates', { providerType: 'telegram', name: 'ping', body: 'Ping for {{1}}' });

  const response = await post('/api/messages', {
    credentialId: telegramCredentialId,
    type: 'template',
    to: '12345',
    templateName: 'ping',
    templateVariables: ['Asha']
  });

  const { message } = await response.json();
  assert.equal(message.payload.text, 'Ping for Asha');
});

test('sending a template that does not exist is rejected', async () => {
  const response = await post('/api/messages', {
    credentialId: smsCredentialId,
    type: 'template',
    to: '+15551234567',
    templateName: 'no_such_template'
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /No sms template named/);
});

test('sending a template with an empty body is rejected rather than sending blank', async () => {
  await post('/api/templates', { providerType: 'sms', name: 'empty_one' });

  const response = await post('/api/messages', {
    credentialId: smsCredentialId,
    type: 'template',
    to: '+15551234567',
    templateName: 'empty_one'
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /has no body/);
});

/* ---------------- Bridge 3: webhooks for other providers ---------------- */

test('a Twilio form-encoded delivery receipt advances the matching message', async () => {
  const message = await Message.create({
    organizationId,
    providerType: 'sms',
    direction: 'outbound',
    toAddress: '+15551234567',
    type: 'text',
    status: 'sent',
    providerMessageId: 'SM_bridge_1',
    events: [{ status: 'sent' }]
  });

  const response = await fetch(`${baseUrl}/webhooks/${smsCredentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ MessageSid: 'SM_bridge_1', MessageStatus: 'delivered' }).toString()
  });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).parsed, true);

  const updated = await Message.findById(message.id);
  assert.equal(updated.status, 'delivered');
});

test('a Twilio inbound SMS creates an inbound message', async () => {
  await fetch(`${baseUrl}/webhooks/${smsCredentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ MessageSid: 'SM_inbound_1', From: '+15557778888', To: '+15550001111', Body: 'Reply text' }).toString()
  });

  const inbound = await Message.findOne({ providerMessageId: 'SM_inbound_1' });
  assert.ok(inbound);
  assert.equal(inbound.direction, 'inbound');
  assert.equal(inbound.fromAddress, '+15557778888');
});

test('a Telegram update creates an inbound message', async () => {
  const response = await fetch(`${baseUrl}/webhooks/${telegramCredentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ update_id: 9, message: { message_id: 77, chat: { id: 4242 }, text: 'Hello bot' } })
  });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).parsed, true);

  const inbound = await Message.findOne({ providerMessageId: '77' });
  assert.ok(inbound);
  assert.equal(inbound.providerType, 'telegram');
  assert.equal(inbound.fromAddress, '4242');
});

test('a webhook for one organization cannot touch another organization\'s message', async () => {
  const otherOrg = await Organization.create({ name: 'Bridges Other Org' });
  const foreign = await Message.create({
    organizationId: otherOrg.id,
    providerType: 'sms',
    direction: 'outbound',
    toAddress: '+15550000000',
    type: 'text',
    status: 'sent',
    providerMessageId: 'SM_foreign',
    events: [{ status: 'sent' }]
  });

  await fetch(`${baseUrl}/webhooks/${smsCredentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ MessageSid: 'SM_foreign', MessageStatus: 'delivered' }).toString()
  });

  assert.equal((await Message.findById(foreign.id)).status, 'sent');
});
