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

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-platform-test';

let server;
let baseUrl;
let superadminCookie;
let orgAdminCookie;
let targetOrgId;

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
    key: 'platformtest-plan',
    name: 'Platform Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  });
  await Plan.create({
    key: 'platformtest-upgrade',
    name: 'Platform Upgrade Plan',
    order: 1,
    priceMonthlyCents: 9900,
    allowedProviderTypes: ['whatsapp'],
    maxUsers: 5,
    maxMessagesPerMonth: 500
  });

  const org = await Organization.create({ name: 'Target Org', planId: plan.id, subscriptionStatus: 'active' });
  targetOrgId = org.id;

  await User.create({
    email: 'super@platformtest.local',
    passwordHash: await bcrypt.hash('SuperPass123', 10),
    role: 'admin',
    isPlatformSuperadmin: true
  });
  await User.create({
    email: 'orgadmin@platformtest.local',
    passwordHash: await bcrypt.hash('OrgAdminPass123', 10),
    role: 'admin',
    organizationId: org.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  superadminCookie = await loginAs('super@platformtest.local', 'SuperPass123');
  orgAdminCookie = await loginAs('orgadmin@platformtest.local', 'OrgAdminPass123');
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('platform routes reject unauthenticated requests', async () => {
  const response = await fetch(`${baseUrl}/api/platform/organizations`);
  assert.equal(response.status, 401);
});

test('a regular org admin is forbidden from the platform area', async () => {
  const list = await fetch(`${baseUrl}/api/platform/organizations`, { headers: { Cookie: orgAdminCookie } });
  assert.equal(list.status, 403);

  const patch = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: orgAdminCookie },
    body: JSON.stringify({ subscriptionStatus: 'canceled' })
  });
  assert.equal(patch.status, 403);
});

test('superadmin lists every organization with counts', async () => {
  const response = await fetch(`${baseUrl}/api/platform/organizations`, { headers: { Cookie: superadminCookie } });
  assert.equal(response.status, 200);

  const organizations = await response.json();
  const target = organizations.find((o) => o.id === targetOrgId);
  assert.ok(target, 'expected the target org in the list');
  assert.equal(target.plan.key, 'platformtest-plan');
  assert.equal(target.subscriptionStatus, 'active');
  assert.equal(target.counts.users, 1, 'the superadmin belongs to no org and must not be counted here');
  assert.equal(target.counts.credentials, 0);
  assert.equal(target.counts.templates, 0);
});

test('superadmin can change an organization plan', async () => {
  const response = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ planKey: 'platformtest-upgrade' })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.plan.key, 'platformtest-upgrade');

  // put it back so later tests still have the multi-provider plan
  await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ planKey: 'platformtest-plan' })
  });
});

test('rejects an invalid status, an unknown plan, and an empty update', async () => {
  const badStatus = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ subscriptionStatus: 'exploded' })
  });
  assert.equal(badStatus.status, 400);

  const badPlan = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ planKey: 'no-such-plan' })
  });
  assert.equal(badPlan.status, 400);

  const empty = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({})
  });
  assert.equal(empty.status, 400);
});

test('404s for an organization that does not exist', async () => {
  const response = await fetch(`${baseUrl}/api/platform/organizations/${new mongoose.Types.ObjectId()}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ subscriptionStatus: 'canceled' })
  });
  assert.equal(response.status, 404);
});

test('suspension is enforced: writes blocked, reads still allowed, then reversible', async () => {
  // healthy to start
  const before = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: orgAdminCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'pre_suspension' })
  });
  assert.equal(before.status, 201);

  // suspend
  const suspend = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ subscriptionStatus: 'canceled' })
  });
  assert.equal(suspend.status, 200);

  // writes blocked across the org-scoped routers
  const blockedTemplate = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: orgAdminCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'during_suspension' })
  });
  assert.equal(blockedTemplate.status, 403);

  const blockedCredential = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: orgAdminCookie },
    body: JSON.stringify({ providerType: 'telegram', label: 'Blocked Bot', botToken: 'x' })
  });
  assert.equal(blockedCredential.status, 403);

  // reads still work — the org can see what it had
  const stillReadable = await fetch(`${baseUrl}/api/templates`, { headers: { Cookie: orgAdminCookie } });
  assert.equal(stillReadable.status, 200);
  const templates = await stillReadable.json();
  assert.ok(templates.some((t) => t.name === 'pre_suspension'));

  // reactivate, writes work again
  const reactivate = await fetch(`${baseUrl}/api/platform/organizations/${targetOrgId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superadminCookie },
    body: JSON.stringify({ subscriptionStatus: 'active' })
  });
  assert.equal(reactivate.status, 200);

  const after = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: orgAdminCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'post_reactivation' })
  });
  assert.equal(after.status, 201);
});
