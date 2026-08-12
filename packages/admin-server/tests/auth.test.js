import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-test';

let server;
let baseUrl;

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

test.before(async () => {
  await connectDb(mongoUri);
  // Wait for the unique index on users.email before asserting duplicate handling.
  await User.init();
  const plan = await Plan.create({
    key: 'authtest-plan',
    name: 'Auth Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp'],
    maxUsers: 10,
    maxMessagesPerMonth: null
  });
  const org = await Organization.create({ name: 'Test Org', planId: plan.id, subscriptionStatus: 'active' });
  await User.create({
    email: 'admin@test.local',
    passwordHash: await bcrypt.hash('AdminPass123', 10),
    role: 'admin',
    organizationId: org.id
  });
  await User.create({
    email: 'viewer@test.local',
    passwordHash: await bcrypt.hash('ViewerPass123', 10),
    role: 'viewer',
    organizationId: org.id
  });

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

test('rejects an unauthenticated /me request', async () => {
  const response = await fetch(`${baseUrl}/api/auth/me`);
  assert.equal(response.status, 401);
});

test('rejects a bad password', async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@test.local', password: 'wrong' })
  });
  assert.equal(response.status, 401);
});

test('logs in, reads /me, then logs out', async () => {
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@test.local', password: 'AdminPass123' })
  });
  assert.equal(loginResponse.status, 200);

  const cookie = extractCookie(loginResponse);
  assert.ok(cookie, 'expected a session cookie');

  const meResponse = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
  const me = await meResponse.json();
  assert.equal(me.email, 'admin@test.local');
  assert.equal(me.role, 'admin');
  assert.ok(me.organizationId, 'expected /me to include organizationId');

  const logoutResponse = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(logoutResponse.status, 204);

  const afterLogout = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(afterLogout.status, 401);
});

test('viewers are forbidden from admin-only user management', async () => {
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'viewer@test.local', password: 'ViewerPass123' })
  });
  const cookie = extractCookie(loginResponse);

  const response = await fetch(`${baseUrl}/api/users`, { headers: { Cookie: cookie } });
  assert.equal(response.status, 403);
});

test('admins can create a user but not delete themselves', async () => {
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@test.local', password: 'AdminPass123' })
  });
  const cookie = extractCookie(loginResponse);
  const me = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } })).json();

  const createResponse = await fetch(`${baseUrl}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ email: 'new-viewer@test.local', password: 'NewViewer123', role: 'viewer' })
  });
  assert.equal(createResponse.status, 201);

  const dupeResponse = await fetch(`${baseUrl}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ email: 'new-viewer@test.local', password: 'NewViewer123', role: 'viewer' })
  });
  assert.equal(dupeResponse.status, 409);

  const selfDeleteResponse = await fetch(`${baseUrl}/api/users/${me.id}`, { method: 'DELETE', headers: { Cookie: cookie } });
  assert.equal(selfDeleteResponse.status, 400);
});
