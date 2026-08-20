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

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-profile-test';

let server;
let baseUrl;
let viewerCookie;
let superadminCookie;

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
  // Index builds are async; without this a unique-email clash can surface as a
  // flake in whichever test happens to run first.
  await User.init();

  const plan = await Plan.create({
    key: 'profiletest-plan',
    name: 'Profile Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });
  const org = await Organization.create({ name: 'Profile Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({
    email: 'viewer@profile.local',
    name: 'Viewer Vic',
    passwordHash: await bcrypt.hash('ViewerPass123', 10),
    role: 'viewer',
    organizationId: org.id
  });
  await User.create({
    email: 'root@profile.local',
    passwordHash: await bcrypt.hash('RootPass123', 10),
    role: 'admin',
    isPlatformSuperadmin: true
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  viewerCookie = await loginAs('viewer@profile.local', 'ViewerPass123');
  superadminCookie = await loginAs('root@profile.local', 'RootPass123');
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('profile requires a session', async () => {
  const response = await fetch(`${baseUrl}/api/profile`);
  assert.equal(response.status, 401);
});

test('a viewer can read their own profile including their organization', async () => {
  const response = await fetch(`${baseUrl}/api/profile`, { headers: { Cookie: viewerCookie } });
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.equal(body.email, 'viewer@profile.local');
  assert.equal(body.name, 'Viewer Vic');
  assert.equal(body.role, 'viewer');
  assert.equal(body.organization.name, 'Profile Org');
  assert.equal(body.passwordHash, undefined, 'the hash must never be serialized');
});

test('a superadmin has no organization but still has a profile', async () => {
  const response = await fetch(`${baseUrl}/api/profile`, { headers: { Cookie: superadminCookie } });
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.equal(body.isPlatformSuperadmin, true);
  assert.equal(body.organization, null);
});

test('signing in carries the display name, so the topbar does not change on reload', async () => {
  // The login response seeds the client's user object; /auth/me refreshes it.
  // If only one of them carries the name, the corner shows an email until the
  // first reload and a name afterwards.
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'viewer@profile.local', password: 'ViewerPass123' })
  });
  const login = await response.json();
  const cookie = extractCookie(response);
  const me = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } })).json();

  assert.equal(login.name, me.name, 'login and /auth/me must agree');
  assert.equal(login.name, 'Viewer Vic');
});

test('a viewer can rename themselves, and /auth/me reflects it', async () => {
  const response = await fetch(`${baseUrl}/api/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ name: '  Victoria Viewer  ' })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).name, 'Victoria Viewer', 'the name should be trimmed');

  const me = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: viewerCookie } })).json();
  assert.equal(me.name, 'Victoria Viewer', 'the topbar reads the name from the session');
});

test('role and email cannot be escalated through the profile endpoint', async () => {
  const response = await fetch(`${baseUrl}/api/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ role: 'admin', email: 'hijack@profile.local', isPlatformSuperadmin: true })
  });
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.equal(body.role, 'viewer');
  assert.equal(body.email, 'viewer@profile.local');
  assert.equal(body.isPlatformSuperadmin, false);
});

test('changing a password requires the current one', async () => {
  const wrong = await fetch(`${baseUrl}/api/profile/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ currentPassword: 'NotMyPassword', newPassword: 'BrandNewPass1' })
  });
  assert.equal(wrong.status, 400);

  const stillWorks = await loginAs('viewer@profile.local', 'ViewerPass123');
  assert.ok(stillWorks, 'the old password must still be valid after a failed change');
});

test('short new passwords are rejected', async () => {
  const response = await fetch(`${baseUrl}/api/profile/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ currentPassword: 'ViewerPass123', newPassword: 'short' })
  });
  assert.equal(response.status, 400);
});

test('a correct current password changes the password, and the new one signs in', async () => {
  const response = await fetch(`${baseUrl}/api/profile/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ currentPassword: 'ViewerPass123', newPassword: 'BrandNewPass1' })
  });
  assert.equal(response.status, 200);

  assert.ok(await loginAs('viewer@profile.local', 'BrandNewPass1'), 'the new password should work');

  const oldPasswordResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'viewer@profile.local', password: 'ViewerPass123' })
  });
  assert.equal(oldPasswordResponse.status, 401, 'the old password should stop working');
});
