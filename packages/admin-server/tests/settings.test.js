import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-settings-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgCookie;

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

// Retries a read until it satisfies `predicate`, for assertions against writes
// the server performs after it has already responded.
async function eventually(read, predicate, { attempts = 20, delayMs = 50 } = {}) {
  let latest;
  for (let i = 0; i < attempts; i += 1) {
    latest = await read();
    if (predicate(latest)) return latest;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return latest;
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
    key: 'settingstest-plan',
    name: 'Settings Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });
  const org = await Organization.create({ name: 'Settings Org', planId: plan.id, subscriptionStatus: 'active' });
  const otherOrg = await Organization.create({ name: 'Other Settings Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@set.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@set.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@otherset.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@set.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@set.local', 'ViewerPass123');
  otherOrgCookie = await loginAs('admin@otherset.local', 'OtherPass123');
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('settings groups return defaults before anything is saved', async () => {
  for (const group of ['general', 'appearance', 'notifications']) {
    const response = await fetch(`${baseUrl}/api/settings/${group}`, { headers: { Cookie: adminCookie } });
    assert.equal(response.status, 200, `${group} should be readable`);
  }

  const appearance = await (await fetch(`${baseUrl}/api/settings/appearance`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(appearance.theme, 'system');
  assert.equal(appearance.productName, 'CIF Admin');
});

test('admins can save appearance; viewers cannot', async () => {
  const saved = await fetch(`${baseUrl}/api/settings/appearance`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ theme: 'dark', productName: 'Acme Messaging', accentColor: '#ff6600' })
  });
  assert.equal(saved.status, 200);
  const body = await saved.json();
  assert.equal(body.theme, 'dark');
  assert.equal(body.productName, 'Acme Messaging');
  // unspecified keys keep their defaults rather than vanishing
  assert.equal(body.backgroundMode, 'solid');

  const viewerAttempt = await fetch(`${baseUrl}/api/settings/appearance`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ theme: 'light' })
  });
  assert.equal(viewerAttempt.status, 403);
});

test('saved settings persist and are org-scoped', async () => {
  const mine = await (await fetch(`${baseUrl}/api/settings/appearance`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(mine.productName, 'Acme Messaging');

  const theirs = await (await fetch(`${baseUrl}/api/settings/appearance`, { headers: { Cookie: otherOrgCookie } })).json();
  assert.equal(theirs.productName, 'CIF Admin', "another org must not inherit this org's branding");
});

test('unknown setting keys are rejected rather than silently stored', async () => {
  const response = await fetch(`${baseUrl}/api/settings/general`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ defaultProviderType: 'sms', somethingBogus: true })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Unknown setting/);
});

test('an unknown settings group is not routable', async () => {
  const response = await fetch(`${baseUrl}/api/settings/nonsense`, { headers: { Cookie: adminCookie } });
  assert.equal(response.status, 404);
});

test('sensitive actions are recorded in the audit log', async () => {
  await fetch(`${baseUrl}/api/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: 'Audited key' })
  });

  // recordAudit is fire-and-forget by design — the route responds without
  // waiting for the audit write, so the entry can land microseconds after the
  // response. Poll rather than assert once, or this races intermittently.
  const entries = await eventually(
    async () => {
      const response = await fetch(`${baseUrl}/api/settings/audit`, { headers: { Cookie: adminCookie } });
      assert.equal(response.status, 200);
      return (await response.json()).entries;
    },
    (found) => found.some((e) => e.action === 'apikey.create') && found.some((e) => e.action === 'settings.appearance.update')
  );

  assert.ok(entries.some((e) => e.action === 'apikey.create'), 'expected the api key creation to be audited');
  assert.ok(entries.some((e) => e.action === 'settings.appearance.update'), 'expected the settings change to be audited');
  assert.ok(entries.every((e) => e.actorEmail === 'admin@set.local'));
});

test('viewers cannot read the audit log', async () => {
  const response = await fetch(`${baseUrl}/api/settings/audit`, { headers: { Cookie: viewerCookie } });
  assert.equal(response.status, 403);
});

test('the audit log is org-scoped', async () => {
  const theirs = await (await fetch(`${baseUrl}/api/settings/audit`, { headers: { Cookie: otherOrgCookie } })).json();
  assert.equal(theirs.total, 0);
});

test('export returns config without secrets, and import restores templates', async () => {
  await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'telegram', label: 'Export Bot', botToken: 'super-secret-bot-token' })
  });
  await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'exported_template', body: 'Hello' })
  });

  const exportResponse = await fetch(`${baseUrl}/api/settings/export`, { headers: { Cookie: adminCookie } });
  assert.equal(exportResponse.status, 200);
  const exported = await exportResponse.json();

  assert.equal(JSON.stringify(exported).includes('super-secret-bot-token'), false, 'exports must never contain secrets');
  assert.ok(exported.credentials.some((c) => c.secretsRequired.includes('botToken')));
  assert.ok(exported.templates.some((t) => t.name === 'exported_template'));

  // Importing into a different org recreates the templates there
  const importResponse = await fetch(`${baseUrl}/api/settings/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgCookie },
    body: JSON.stringify(exported)
  });
  assert.equal(importResponse.status, 200);
  const result = await importResponse.json();
  assert.ok(result.templatesImported >= 1);
  assert.equal(result.credentialsImported, 0);

  // Re-importing skips duplicates instead of erroring
  const second = await fetch(`${baseUrl}/api/settings/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgCookie },
    body: JSON.stringify(exported)
  });
  assert.equal((await second.json()).templatesImported, 0);
});

test('the dashboard reports real counts, not placeholders', async () => {
  const response = await fetch(`${baseUrl}/api/dashboard`, { headers: { Cookie: adminCookie } });
  assert.equal(response.status, 200);
  const data = await response.json();

  assert.equal(typeof data.stats.credentials, 'number');
  assert.equal(typeof data.stats.templates, 'number');
  assert.ok(data.stats.credentials >= 1, 'should count the credential created above');
  assert.equal(data.usage.messageLimit, 1000);
  assert.equal(data.usage.planName, 'Settings Test Plan');
  assert.ok(Array.isArray(data.activity));

  // With no sends at all, delivery rate must be null rather than a
  // misleading 0% that looks like an outage.
  assert.equal(data.stats.deliveryRate, null);
});
