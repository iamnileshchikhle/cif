import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { ApiKey } from '../src/models/ApiKey.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-apikeys-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let apiKey;
let apiKeyId;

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
    key: 'apikeytest-plan',
    name: 'API Key Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  });
  const org = await Organization.create({ name: 'API Key Test Org', planId: plan.id, subscriptionStatus: 'active' });
  const otherOrg = await Organization.create({ name: 'Other API Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@akt.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@akt.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@otherakt.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@akt.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@akt.local', 'ViewerPass123');
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('viewers cannot manage API keys', async () => {
  const list = await fetch(`${baseUrl}/api/api-keys`, { headers: { Cookie: viewerCookie } });
  assert.equal(list.status, 403);
});

test('creating a key returns the full value exactly once', async () => {
  const response = await fetch(`${baseUrl}/api/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: 'CI pipeline' })
  });
  assert.equal(response.status, 201);

  const created = await response.json();
  assert.ok(created.key.startsWith('cif_sk_'), 'expected a prefixed key');
  assert.ok(created.keyPreview.includes('…'));
  apiKey = created.key;
  apiKeyId = created.id;

  // The raw key must not be recoverable from any later read
  const list = await (await fetch(`${baseUrl}/api/api-keys`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(JSON.stringify(list).includes(apiKey), false, 'the raw key must never be returned again');

  // …nor stored in plaintext
  const stored = await ApiKey.findById(apiKeyId);
  assert.equal(stored.keyHash.includes(apiKey), false);
  assert.equal(stored.keyHash.length, 64, 'expected a sha-256 hex digest');
});

test('a label is required', async () => {
  const response = await fetch(`${baseUrl}/api/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: '   ' })
  });
  assert.equal(response.status, 400);
});

test('the key actually authenticates real API calls — no cookie needed', async () => {
  const response = await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: `Bearer ${apiKey}` } });
  assert.equal(response.status, 200);

  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${apiKey}` } });
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.email, 'admin@akt.local');
});

test('a key can perform real work — creating a template', async () => {
  const response = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ providerType: 'sms', name: 'via_api_key' })
  });
  assert.equal(response.status, 201);
});

test('using a key stamps lastUsedAt', async () => {
  await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: `Bearer ${apiKey}` } });
  // the stamp is best-effort/async, so allow it a moment
  await new Promise((resolve) => setTimeout(resolve, 250));
  const stored = await ApiKey.findById(apiKeyId);
  assert.ok(stored.lastUsedAt, 'expected lastUsedAt to be set after use');
});

test('a garbage or unknown key is rejected', async () => {
  const bogus = await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: 'Bearer cif_sk_not-a-real-key' } });
  assert.equal(bogus.status, 401);
});

test('an API key cannot mint further API keys', async () => {
  const response = await fetch(`${baseUrl}/api/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ label: 'self-replicating' })
  });
  assert.equal(response.status, 403);
});

test('an API key never carries platform-superadmin access', async () => {
  const response = await fetch(`${baseUrl}/api/platform/organizations`, { headers: { Authorization: `Bearer ${apiKey}` } });
  assert.equal(response.status, 403);
});

test('an API key is scoped to its own organization', async () => {
  const otherOrgCookie = await loginAs('admin@otherakt.local', 'OtherPass123');
  await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'other_org_only' })
  });

  const viaKey = await (await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: `Bearer ${apiKey}` } })).json();
  assert.equal(
    viaKey.some((t) => t.name === 'other_org_only'),
    false,
    "the key must not see another organization's templates"
  );
});

test('revoking a key immediately stops it working, and is reflected in the list', async () => {
  const revoke = await fetch(`${baseUrl}/api/api-keys/${apiKeyId}`, { method: 'DELETE', headers: { Cookie: adminCookie } });
  assert.equal(revoke.status, 200);
  assert.ok((await revoke.json()).revokedAt);

  const afterRevoke = await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: `Bearer ${apiKey}` } });
  assert.equal(afterRevoke.status, 401);

  // kept for the audit trail rather than deleted outright
  const list = await (await fetch(`${baseUrl}/api/api-keys`, { headers: { Cookie: adminCookie } })).json();
  assert.ok(list.some((k) => k.id === apiKeyId && k.revokedAt));
});

test('revoking a key from another organization 404s', async () => {
  const otherOrgCookie = await loginAs('admin@otherakt.local', 'OtherPass123');
  const created = await (
    await fetch(`${baseUrl}/api/api-keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ label: 'cross-org target' })
    })
  ).json();

  const response = await fetch(`${baseUrl}/api/api-keys/${created.id}`, { method: 'DELETE', headers: { Cookie: otherOrgCookie } });
  assert.equal(response.status, 404);
});

test('API key requests do not create session documents', async () => {
  const before = await mongoose.connection.db.collection('sessions').countDocuments();
  for (let i = 0; i < 5; i += 1) {
    await fetch(`${baseUrl}/api/templates`, { headers: { Authorization: 'Bearer cif_sk_still-not-real' } });
  }
  const after = await mongoose.connection.db.collection('sessions').countDocuments();
  assert.equal(after, before, 'stateless API calls must not accumulate sessions');
});
