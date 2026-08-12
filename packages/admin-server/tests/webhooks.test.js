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
import { WebhookEvent } from '../src/models/WebhookEvent.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-webhooks-test';

let server;
let baseUrl;
let adminCookie;
let otherOrgAdminCookie;
let credentialId;
let organizationId;
let providerId;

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

function statusPayload(wamid, status) {
  return {
    entry: [{ changes: [{ value: { metadata: { phone_number_id: '123' }, statuses: [{ id: wamid, status }] } }] }]
  };
}

test.before(async () => {
  await connectDb(mongoUri);

  const plan = await Plan.create({
    key: 'webhookstest-plan',
    name: 'Webhooks Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  });
  const org = await Organization.create({ name: 'Webhooks Test Org', planId: plan.id, subscriptionStatus: 'active' });
  const otherOrg = await Organization.create({ name: 'Other Webhooks Org', planId: plan.id, subscriptionStatus: 'active' });
  organizationId = org.id;

  await User.create({ email: 'admin@wh.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({
    email: 'admin@otherwh.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@wh.local', 'AdminPass123');
  otherOrgAdminCookie = await loginAs('admin@otherwh.local', 'OtherPass123');

  const credentialResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Webhook Line',
      accessToken: 'fake-token',
      phoneNumberId: '123',
      verifyToken: 'my-verify-token'
    })
  });
  const credential = await credentialResponse.json();
  credentialId = credential.id;

  const stored = await (await import('../src/models/Credential.js')).Credential.findById(credentialId);
  providerId = stored.providerId;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('verification handshake echoes the challenge only when the token matches', async () => {
  const ok = await fetch(
    `${baseUrl}/webhooks/${credentialId}?hub.mode=subscribe&hub.verify_token=my-verify-token&hub.challenge=abc123`
  );
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'abc123');

  const wrongToken = await fetch(
    `${baseUrl}/webhooks/${credentialId}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123`
  );
  assert.equal(wrongToken.status, 403);
});

test('verification 404s for an unknown credential id', async () => {
  const response = await fetch(
    `${baseUrl}/webhooks/${new mongoose.Types.ObjectId()}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=y`
  );
  assert.equal(response.status, 404);
});

test('the receiver needs no session — it is called by the provider, not a user', async () => {
  const response = await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(statusPayload('wamid.unknown', 'delivered'))
  });
  assert.equal(response.status, 200);
});

test('an unmatched status event is still stored raw, never dropped', async () => {
  await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(statusPayload('wamid.does-not-exist', 'delivered'))
  });

  const stored = await WebhookEvent.findOne({ 'rawPayload.entry.0.changes.0.value.statuses.0.id': 'wamid.does-not-exist' });
  assert.ok(stored, 'expected the raw event to be persisted');
  assert.equal(stored.matched, false);
});

test('a delivery receipt advances the matching message and appends to its timeline', async () => {
  const message = await Message.create({
    organizationId,
    providerId,
    credentialId,
    providerType: 'whatsapp',
    direction: 'outbound',
    toAddress: '+919876543210',
    type: 'text',
    status: 'sent',
    providerMessageId: 'wamid.deliverme',
    events: [{ status: 'queued' }, { status: 'sent' }]
  });

  const response = await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(statusPayload('wamid.deliverme', 'delivered'))
  });
  assert.equal(response.status, 200);

  const updated = await Message.findById(message.id);
  assert.equal(updated.status, 'delivered');
  assert.deepEqual(
    updated.events.map((e) => e.status),
    ['queued', 'sent', 'delivered']
  );
});

test('out-of-order events never downgrade a message status', async () => {
  const message = await Message.create({
    organizationId,
    providerId,
    credentialId,
    providerType: 'whatsapp',
    direction: 'outbound',
    toAddress: '+919876543211',
    type: 'text',
    status: 'sent',
    providerMessageId: 'wamid.outoforder',
    events: [{ status: 'sent' }]
  });

  // 'read' arrives first, then a late 'delivered'
  await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(statusPayload('wamid.outoforder', 'read'))
  });
  await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(statusPayload('wamid.outoforder', 'delivered'))
  });

  const updated = await Message.findById(message.id);
  assert.equal(updated.status, 'read', 'a late delivered must not overwrite read');
  assert.equal(updated.events.length, 3, 'but both events are still recorded on the timeline');
});

test('an inbound message creates a new inbound message row', async () => {
  const payload = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: '123' },
              messages: [{ id: 'wamid.inbound1', from: '+919000011122', type: 'text', text: { body: 'Hello there' } }]
            }
          }
        ]
      }
    ]
  };

  const response = await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  assert.equal(response.status, 200);

  const inbound = await Message.findOne({ providerMessageId: 'wamid.inbound1' });
  assert.ok(inbound);
  assert.equal(inbound.direction, 'inbound');
  assert.equal(inbound.fromAddress, '+919000011122');
  assert.equal(inbound.status, 'delivered');
});

test('a status event cannot touch another organization\'s message', async () => {
  const otherOrg = await Organization.findOne({ name: 'Other Webhooks Org' });
  const foreign = await Message.create({
    organizationId: otherOrg.id,
    providerType: 'whatsapp',
    direction: 'outbound',
    toAddress: '+919999999999',
    type: 'text',
    status: 'sent',
    providerMessageId: 'wamid.foreign',
    events: [{ status: 'sent' }]
  });

  // Delivered posted to OUR credential, referencing THEIR wamid
  await fetch(`${baseUrl}/webhooks/${credentialId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(statusPayload('wamid.foreign', 'delivered'))
  });

  const untouched = await Message.findById(foreign.id);
  assert.equal(untouched.status, 'sent', "another org's message must not be modified");
});

test('admin config lists a callback URL per credential', async () => {
  const response = await fetch(`${baseUrl}/api/webhooks/config`, { headers: { Cookie: adminCookie } });
  assert.equal(response.status, 200);

  const config = await response.json();
  const entry = config.find((c) => c.credentialId === credentialId);
  assert.ok(entry);
  assert.match(entry.callbackUrl, new RegExp(`/webhooks/${credentialId}$`));
  assert.equal(entry.hasVerifyToken, true);
});

test('the event log is org-scoped', async () => {
  const own = await fetch(`${baseUrl}/api/webhooks/events`, { headers: { Cookie: adminCookie } });
  const ownBody = await own.json();
  assert.ok(ownBody.total > 0);

  const foreign = await fetch(`${baseUrl}/api/webhooks/events`, { headers: { Cookie: otherOrgAdminCookie } });
  const foreignBody = await foreign.json();
  assert.equal(foreignBody.total, 0, "other org must not see this org's webhook events");
});

test('the admin webhook views still require authentication', async () => {
  const config = await fetch(`${baseUrl}/api/webhooks/config`);
  assert.equal(config.status, 401);

  const events = await fetch(`${baseUrl}/api/webhooks/events`);
  assert.equal(events.status, 401);
});
