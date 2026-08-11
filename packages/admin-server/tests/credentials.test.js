import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-credentials-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;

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
  await User.create({
    email: 'admin@credtest.local',
    passwordHash: await bcrypt.hash('AdminPass123', 10),
    role: 'admin'
  });
  await User.create({
    email: 'viewer@credtest.local',
    passwordHash: await bcrypt.hash('ViewerPass123', 10),
    role: 'viewer'
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@credtest.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@credtest.local', 'ViewerPass123');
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

test('admin creates a credential and the token is never returned in full', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: 'Support Line', accessToken: 'secret-token-abcd', phoneNumberId: '918899000012' })
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json();

  assert.equal(created.label, 'Support Line');
  assert.equal(created.providerType, 'whatsapp');
  assert.equal(created.accessTokenPreview, '••••abcd');
  assert.equal(JSON.stringify(created).includes('secret-token-abcd'), false);

  const listResponse = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: adminCookie } });
  const list = await listResponse.json();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, created.id);
});

test('reusing the same label keeps a single provider document', async () => {
  await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: 'Second Line', accessToken: 'another-token-wxyz', phoneNumberId: '918899000099' })
  });

  const listResponse = await fetch(`${baseUrl}/api/credentials`, { headers: { Cookie: adminCookie } });
  const labels = (await listResponse.json()).map((c) => c.label);
  assert.deepEqual(new Set(labels), new Set(['Support Line', 'Second Line']));
});

test('admin can delete a credential', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: 'Temp Line', accessToken: 'temp-token-9999', phoneNumberId: '918899000000' })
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

test('test endpoint reports failure for an invalid token without throwing', async () => {
  const createResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ label: 'Unreachable Line', accessToken: 'not-a-real-token', phoneNumberId: '000000000' })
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
