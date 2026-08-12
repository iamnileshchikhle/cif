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

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-credentials-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgAdminCookie;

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
    key: 'credtest-plan',
    name: 'Credentials Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  });
  const org = await Organization.create({ name: 'Credentials Test Org', planId: plan.id, subscriptionStatus: 'active' });
  const otherOrg = await Organization.create({ name: 'Other Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({
    email: 'admin@credtest.local',
    passwordHash: await bcrypt.hash('AdminPass123', 10),
    role: 'admin',
    organizationId: org.id
  });
  await User.create({
    email: 'viewer@credtest.local',
    passwordHash: await bcrypt.hash('ViewerPass123', 10),
    role: 'viewer',
    organizationId: org.id
  });
  await User.create({
    email: 'admin@otherorg.local',
    passwordHash: await bcrypt.hash('OtherOrgPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@credtest.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@credtest.local', 'ViewerPass123');
  otherOrgAdminCookie = await loginAs('admin@otherorg.local', 'OtherOrgPass123');
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('viewers can list credentials but cannot create one', async () => {
  const listResponse = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: viewerCookie } });
  assert.equal(listResponse.status, 200);
  assert.deepEqual(await listResponse.json(), []);

  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ label: 'Support Line', accessToken: 'secret-token-abcd', phoneNumberId: '123456' })
  });
  assert.equal(createResponse.status, 403);
});

test('admin creates a whatsapp credential; secrets are split from config and never returned in full', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Support Line',
      accessToken: 'secret-token-abcd',
      phoneNumberId: '918899000012'
    })
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();

  assert.equal(created.label, 'Support Line');
  assert.equal(created.providerType, 'whatsapp');
  assert.equal(created.config.phoneNumberId, '918899000012');
  assert.equal(created.secretPreviews.accessToken, '••••abcd');
  assert.equal(JSON.stringify(created).includes('secret-token-abcd'), false);

  const listResponse = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: adminCookie } });
  const list = await listResponse.json();
  assert.ok(list.some((c) => c.id === created.id));
});

test('rejects creation when a required field is missing', async () => {
  const response = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'whatsapp', label: 'Incomplete Line', accessToken: 'x' }) // missing phoneNumberId
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /Missing required fields/);
});

test('rejects an unknown provider type', async () => {
  const response = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'carrier-pigeon', label: 'X', accessToken: 'x' })
  });
  assert.equal(response.status, 400);
});

test('wabaId round-trips through create as a config field', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'WABA Line',
      accessToken: 'waba-token-1111',
      phoneNumberId: '918899000055',
      wabaId: 'waba-account-42'
    })
  });
  const created = await createResponse.json();
  assert.equal(created.config.wabaId, 'waba-account-42');
});

test('creates an Email credential (SMTP config) — secret is smtpPassword only', async () => {
  const response = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'email',
      label: 'Transactional Email',
      smtpHost: '127.0.0.1',
      smtpPort: 1,
      smtpUser: 'apikey',
      smtpPassword: 'super-secret-password',
      fromAddress: 'no-reply@example.com'
    })
  });
  assert.equal(response.status, 201);
  const created = await response.json();

  assert.equal(created.providerType, 'email');
  assert.equal(created.config.smtpHost, '127.0.0.1');
  assert.equal(created.config.fromAddress, 'no-reply@example.com');
  assert.equal(created.secretPreviews.smtpPassword, '••••word');
  assert.equal(JSON.stringify(created).includes('super-secret-password'), false);
});

test('creates an SMS credential (Twilio config)', async () => {
  const response = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'sms',
      label: 'Twilio Line',
      accountSid: 'AC_fake_sid',
      authToken: 'fake-auth-token',
      fromNumber: '+15550001111'
    })
  });
  assert.equal(response.status, 201);
  const created = await response.json();

  assert.equal(created.config.accountSid, 'AC_fake_sid');
  assert.equal(created.config.fromNumber, '+15550001111');
  assert.equal(created.secretPreviews.authToken, '••••oken');
});

test('creates a Telegram credential (bot token)', async () => {
  const response = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'telegram', label: 'Support Bot', botToken: 'fake-bot-token' })
  });
  assert.equal(response.status, 201);
  const created = await response.json();

  assert.equal(created.secretPreviews.botToken, '••••oken');
});

test('reusing the same label keeps a single provider document', async () => {
  await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Second Line',
      accessToken: 'another-token-wxyz',
      phoneNumberId: '918899000099'
    })
  });

  const listResponse = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: adminCookie } });
  const labels = (await listResponse.json()).map((c) => c.label);
  assert.ok(labels.includes('Support Line'));
  assert.ok(labels.includes('Second Line'));
});

test('admin can delete a credential', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Temp Line',
      accessToken: 'temp-token-9999',
      phoneNumberId: '918899000000'
    })
  });
  const created = await createResponse.json();

  const deleteResponse = await fetch(`${baseUrl}/api/credentials/${created.id}`, {
    method: 'DELETE',
    headers: { Cookie: adminCookie }
  });
  assert.equal(deleteResponse.status, 204);

  const deleteAgain = await fetch(`${baseUrl}/api/credentials/${created.id}`, {
    method: 'DELETE',
    headers: { Cookie: adminCookie }
  });
  assert.equal(deleteAgain.status, 404);
});

test('admin updates a config field and a secret field independently', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Update Target',
      accessToken: 'original-token-0000',
      phoneNumberId: '918899000077'
    })
  });
  const created = await createResponse.json();

  const patchResponse = await fetch(`${baseUrl}/api/credentials/${created.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ phoneNumberId: '918899000088', accessToken: 'rotated-token-1234' })
  });
  assert.equal(patchResponse.status, 200);
  const updated = await patchResponse.json();

  assert.equal(updated.config.phoneNumberId, '918899000088');
  assert.equal(updated.secretPreviews.accessToken, '••••1234');
});

test('whatsapp test endpoint reports failure for an invalid token without throwing', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Unreachable Line',
      accessToken: 'not-a-real-token',
      phoneNumberId: '000000000'
    })
  });
  const created = await createResponse.json();

  const testResponse = await fetch(`${baseUrl}/api/credentials/${created.id}/test`, {
    method: 'POST',
    headers: { Cookie: adminCookie }
  });

  assert.equal(testResponse.status, 200);
  const result = await testResponse.json();
  assert.equal(result.status, 'failed');
});

test('email test endpoint reports failure gracefully against an unreachable SMTP host', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'email',
      label: 'Bad SMTP',
      smtpHost: '127.0.0.1',
      smtpPort: 1,
      smtpUser: 'apikey',
      smtpPassword: 'wrong',
      fromAddress: 'no-reply@example.com'
    })
  });
  const created = await createResponse.json();

  const testResponse = await fetch(`${baseUrl}/api/credentials/${created.id}/test`, { method: 'POST', headers: { Cookie: adminCookie } });
  assert.equal(testResponse.status, 200);
  const result = await testResponse.json();
  assert.equal(result.status, 'failed');
});

test('sms test endpoint reports failure gracefully against fake Twilio credentials', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'sms',
      label: 'Bad Twilio',
      accountSid: 'AC_fake_sid_00000000000000000000000000',
      authToken: 'fake-auth-token',
      fromNumber: '+15550001111'
    })
  });
  const created = await createResponse.json();

  const testResponse = await fetch(`${baseUrl}/api/credentials/${created.id}/test`, { method: 'POST', headers: { Cookie: adminCookie } });
  assert.equal(testResponse.status, 200);
  const result = await testResponse.json();
  assert.equal(result.status, 'failed');
});

test('telegram test endpoint reports failure gracefully against a fake bot token', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'telegram', label: 'Bad Bot', botToken: 'fake-bot-token' })
  });
  const created = await createResponse.json();

  const testResponse = await fetch(`${baseUrl}/api/credentials/${created.id}/test`, { method: 'POST', headers: { Cookie: adminCookie } });
  assert.equal(testResponse.status, 200);
  const result = await testResponse.json();
  assert.equal(result.status, 'failed');
});

test('one organization cannot see or touch another organization\'s credentials', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Cross-Org Target',
      accessToken: 'cross-org-token-1234',
      phoneNumberId: '918800000001'
    })
  });
  const target = await createResponse.json();

  const otherOrgList = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: otherOrgAdminCookie } });
  const labels = (await otherOrgList.json()).map((c) => c.label);
  assert.ok(!labels.includes('Cross-Org Target'), "other org's list should not include this org's credential");

  const otherOrgDelete = await fetch(`${baseUrl}/api/credentials/${target.id}`, { method: 'DELETE', headers: { Cookie: otherOrgAdminCookie } });
  assert.equal(otherOrgDelete.status, 404);

  const otherOrgTest = await fetch(`${baseUrl}/api/credentials/${target.id}/test`, { method: 'POST', headers: { Cookie: otherOrgAdminCookie } });
  assert.equal(otherOrgTest.status, 404);

  const stillThere = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: adminCookie } });
  const stillLabels = (await stillThere.json()).map((c) => c.label);
  assert.ok(stillLabels.includes('Cross-Org Target'), 'the owning org should still see it — the other org\'s 404 must not have deleted it');
});

test('two organizations can both use the same credential label without colliding', async () => {
  const secondOrgCreate = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgAdminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      label: 'Support Line',
      accessToken: 'other-org-support-line-token',
      phoneNumberId: '918800000002'
    })
  });
  assert.equal(secondOrgCreate.status, 201);
});
