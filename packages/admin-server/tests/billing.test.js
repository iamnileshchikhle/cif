import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { Plan } from '../src/models/Plan.js';
import { Organization } from '../src/models/Organization.js';
import { User } from '../src/models/User.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-billing-test';

let server;
let baseUrl;

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

test.before(async () => {
  await connectDb(mongoUri);

  // Mongoose builds indexes asynchronously after model init. The duplicate
  // email test below depends on the unique index on users.email actually
  // existing — without this wait, a fresh test DB under load can accept the
  // duplicate and the assertion fails intermittently.
  await User.init();

  await Plan.create([
    { key: 'demo', name: 'Demo', order: 0, priceMonthlyCents: 0, allowedProviderTypes: ['whatsapp'], maxUsers: 1, maxMessagesPerMonth: 100 },
    {
      key: 'growth',
      name: 'Growth',
      order: 1,
      priceMonthlyCents: 7900,
      allowedProviderTypes: ['whatsapp', 'sms', 'email'],
      maxUsers: 10,
      maxMessagesPerMonth: 25000
    }
  ]);

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('plans are listable without authentication, in order', async () => {
  const response = await fetch(`${baseUrl}/api/plans`);
  assert.equal(response.status, 200);
  const plans = await response.json();
  assert.deepEqual(
    plans.map((p) => p.key),
    ['demo', 'growth']
  );
});

test('signup creates an organization + admin user on the demo plan and logs in automatically', async () => {
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'New Signup Co', email: 'founder@newsignup.test', password: 'FounderPass123' })
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.role, 'admin');
  assert.ok(body.organizationId);

  const cookie = extractCookie(response);
  const meResponse = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
  const me = await meResponse.json();
  assert.equal(me.email, 'founder@newsignup.test');

  const billingResponse = await fetch(`${baseUrl}/api/billing`, { headers: { Cookie: cookie } });
  const billing = await billingResponse.json();
  assert.equal(billing.plan.key, 'demo');
  assert.equal(billing.subscriptionStatus, 'trialing');
  assert.ok(billing.trialEndsAt);
});

test('signup rejects a duplicate email and does not leave an orphaned organization', async () => {
  await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Dupe Co', email: 'dupe@newsignup.test', password: 'DupePass123' })
  });

  const secondAttempt = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Dupe Co 2', email: 'dupe@newsignup.test', password: 'DupePass123' })
  });
  assert.equal(secondAttempt.status, 409);

  const orgCount = await Organization.countDocuments({ name: 'Dupe Co 2' });
  assert.equal(orgCount, 0, 'the second organization should have been rolled back');
});

test('signup rejects an unknown plan', async () => {
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Bad Plan Co', email: 'badplan@newsignup.test', password: 'BadPlanPass123', planKey: 'not-a-plan' })
  });
  assert.equal(response.status, 400);
});

test('a demo-plan organization is blocked (402) from creating an email credential or template', async () => {
  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Demo Locked Co', email: 'locked@newsignup.test', password: 'LockedPass123' })
  });
  const cookie = extractCookie(signupResponse);

  const credResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ providerType: 'email', label: 'Notifications', accessToken: 'x', phoneNumberId: 'n/a' })
  });
  assert.equal(credResponse.status, 402);

  const tplResponse = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ providerType: 'email', name: 'welcome', subject: 'Hi' })
  });
  assert.equal(tplResponse.status, 402);

  // whatsapp is on the demo plan, so that should still work
  const whatsappResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ providerType: 'whatsapp', label: 'Support', accessToken: 'x', phoneNumberId: '123' })
  });
  assert.equal(whatsappResponse.status, 201);
});

test('upgrading to growth unlocks email/sms for the same organization', async () => {
  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Upgrade Co', email: 'upgrade@newsignup.test', password: 'UpgradePass123' })
  });
  const cookie = extractCookie(signupResponse);

  const beforeUpgrade = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ providerType: 'sms', name: 'reminder_sms' })
  });
  assert.equal(beforeUpgrade.status, 402);

  const upgradeResponse = await fetch(`${baseUrl}/api/billing`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ planKey: 'growth' })
  });
  assert.equal(upgradeResponse.status, 200);
  const billing = await upgradeResponse.json();
  assert.equal(billing.plan.key, 'growth');
  assert.equal(billing.subscriptionStatus, 'active');

  const afterUpgrade = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ providerType: 'sms', name: 'reminder_sms' })
  });
  assert.equal(afterUpgrade.status, 201);
});

test('a viewer cannot change the plan', async () => {
  const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Viewer Billing Co', email: 'adminviewer@newsignup.test', password: 'AdminPass123' })
  });
  const adminCookie = extractCookie(signupResponse);
  const admin = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: adminCookie } })).json();

  const viewer = await User.create({
    email: 'viewer@newsignup.test',
    passwordHash: await bcrypt.hash('ViewerPass123', 10),
    role: 'viewer',
    organizationId: admin.organizationId
  });

  const viewerLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'viewer@newsignup.test', password: 'ViewerPass123' })
  });
  const viewerCookie = extractCookie(viewerLogin);

  const response = await fetch(`${baseUrl}/api/billing`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ planKey: 'growth' })
  });
  assert.equal(response.status, 403);
  assert.ok(viewer.id);
});
