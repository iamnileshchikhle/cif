import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { Template } from '../src/models/Template.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-templates-test';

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

async function createWhatsappTemplate(name = 'order_confirmation') {
  const response = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      providerType: 'whatsapp',
      name,
      category: 'utility',
      body: 'Hi {{1}}, your order shipped.',
      exampleValues: ['Asha']
    })
  });
  return response.json();
}

test.before(async () => {
  await connectDb(mongoUri);
  // Wait for the compound unique index before asserting duplicate handling.
  await Template.init();
  const plan = await Plan.create({
    key: 'tpltest-plan',
    name: 'Templates Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  });
  const org = await Organization.create({ name: 'Templates Test Org', planId: plan.id, subscriptionStatus: 'active' });
  const otherOrg = await Organization.create({ name: 'Other Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@tpltest.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@tpltest.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@othertpl.local',
    passwordHash: await bcrypt.hash('OtherOrgPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@tpltest.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@tpltest.local', 'ViewerPass123');
  otherOrgAdminCookie = await loginAs('admin@othertpl.local', 'OtherOrgPass123');
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('viewers can list templates but cannot create one', async () => {
  const listResponse = await fetch(`${baseUrl}/api/templates`, { headers: { Cookie: viewerCookie } });
  assert.equal(listResponse.status, 200);
  assert.deepEqual(await listResponse.json(), []);

  const createResponse = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
    body: JSON.stringify({ name: 'order_confirmation', category: 'utility' })
  });
  assert.equal(createResponse.status, 403);
});

test('rejects an unknown provider type', async () => {
  const response = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'carrier-pigeon', name: 'x' })
  });
  assert.equal(response.status, 400);
});

test('whatsapp templates require a category and a Meta-safe name', async () => {
  const missingCategory = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'whatsapp', name: 'order_confirmation' })
  });
  assert.equal(missingCategory.status, 400);
  const missingBody = await missingCategory.json();
  assert.match(missingBody.error, /category is required/);

  const badName = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'whatsapp', name: 'Order Confirmation', category: 'utility' })
  });
  assert.equal(badName.status, 400);
});

test('creates a whatsapp template with the default language and draft status', async () => {
  const template = await createWhatsappTemplate();
  assert.equal(template.language, 'en_US');
  assert.equal(template.status, 'draft');
  assert.equal(template.category, 'utility');
});

test('email templates require a subject, not a category or language', async () => {
  const missingSubject = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'email', name: 'welcome_email' })
  });
  assert.equal(missingSubject.status, 400);

  const created = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'email', name: 'welcome_email', subject: 'Welcome aboard' })
  });
  assert.equal(created.status, 201);
  const template = await created.json();
  assert.equal(template.language, '');
  assert.equal(template.category, '');
  assert.equal(template.subject, 'Welcome aboard');
});

test('sms templates need only a name', async () => {
  const response = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'delivery_reminder', body: 'Your package arrives today.' })
  });
  assert.equal(response.status, 201);
  const template = await response.json();
  assert.equal(template.status, 'draft');
});

test('rejects a duplicate name + language for the same provider', async () => {
  const response = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'whatsapp', name: 'order_confirmation', category: 'utility' })
  });
  assert.equal(response.status, 409);
});

test('whatsapp template status cannot be set manually — must go through submit / refresh-status', async () => {
  const template = await createWhatsappTemplate('manual_status_attempt');

  const response = await fetch(`${baseUrl}/api/templates/${template._id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ status: 'approved' })
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /Meta's review process/);
});

test('sms template status can be set manually since there is no external approval process', async () => {
  const createResponse = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ providerType: 'sms', name: 'manual_status_sms' })
  });
  const template = await createResponse.json();

  const patchResponse = await fetch(`${baseUrl}/api/templates/${template._id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ status: 'active' })
  });
  assert.equal(patchResponse.status, 200);
  const updated = await patchResponse.json();
  assert.equal(updated.status, 'active');

  const invalidStatus = await fetch(`${baseUrl}/api/templates/${template._id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ status: 'approved' })
  });
  assert.equal(invalidStatus.status, 400);
});

test('submit requires a credentialId for the same provider type, with a wabaId configured', async () => {
  const template = await createWhatsappTemplate('submit_flow_template');

  const missingCredential = await fetch(`${baseUrl}/api/templates/${template._id}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({})
  });
  assert.equal(missingCredential.status, 400);

  const badCredential = await fetch(`${baseUrl}/api/templates/${template._id}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: new mongoose.Types.ObjectId().toString() })
  });
  assert.equal(badCredential.status, 400);
});

test('submit fails gracefully (502) against Meta with a fake token instead of crashing', async () => {
  const credResponse = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({
      label: 'Submit Test Line',
      accessToken: 'fake-token-not-real',
      phoneNumberId: '000000000',
      wabaId: 'fake-waba-id'
    })
  });
  const credential = await credResponse.json();

  const template = await createWhatsappTemplate('submit_network_failure');

  const submitResponse = await fetch(`${baseUrl}/api/templates/${template._id}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: credential.id })
  });
  assert.equal(submitResponse.status, 502);
  const body = await submitResponse.json();
  assert.ok(body.error);
});

test('refresh-status requires the template to have been submitted first', async () => {
  const template = await createWhatsappTemplate('never_submitted');

  const response = await fetch(`${baseUrl}/api/templates/${template._id}/refresh-status`, {
    method: 'POST',
    headers: { Cookie: adminCookie }
  });
  assert.equal(response.status, 400);
});

test('admin deletes a template', async () => {
  const template = await createWhatsappTemplate('to_delete');

  const deleteResponse = await fetch(`${baseUrl}/api/templates/${template._id}`, { method: 'DELETE', headers: { Cookie: adminCookie } });
  assert.equal(deleteResponse.status, 204);

  const deleteAgain = await fetch(`${baseUrl}/api/templates/${template._id}`, { method: 'DELETE', headers: { Cookie: adminCookie } });
  assert.equal(deleteAgain.status, 404);
});

test('one organization cannot see, edit, or submit another organization\'s templates', async () => {
  const template = await createWhatsappTemplate('cross_org_template');

  const otherOrgList = await fetch(`${baseUrl}/api/templates`, { headers: { Cookie: otherOrgAdminCookie } });
  const names = (await otherOrgList.json()).map((t) => t.name);
  assert.ok(!names.includes('cross_org_template'));

  const otherOrgPatch = await fetch(`${baseUrl}/api/templates/${template._id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgAdminCookie },
    body: JSON.stringify({ body: 'hijacked' })
  });
  assert.equal(otherOrgPatch.status, 404);

  const otherOrgDelete = await fetch(`${baseUrl}/api/templates/${template._id}`, { method: 'DELETE', headers: { Cookie: otherOrgAdminCookie } });
  assert.equal(otherOrgDelete.status, 404);
});

test('an organization cannot submit its template using another organization\'s credential', async () => {
  const template = await createWhatsappTemplate('cross_org_submit_target');

  const otherOrgCredential = await fetch(`${baseUrl}/api/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgAdminCookie },
    body: JSON.stringify({
      label: 'Other Org WABA',
      accessToken: 'other-org-token-5678',
      phoneNumberId: '918800000009',
      wabaId: 'other-org-waba'
    })
  });
  const credential = await otherOrgCredential.json();

  const submitResponse = await fetch(`${baseUrl}/api/templates/${template._id}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ credentialId: credential.id })
  });
  assert.equal(submitResponse.status, 400);
});

test('two organizations can each have a template with the same name', async () => {
  await createWhatsappTemplate('shared_name');

  const response = await fetch(`${baseUrl}/api/templates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: otherOrgAdminCookie },
    body: JSON.stringify({ providerType: 'whatsapp', name: 'shared_name', category: 'utility' })
  });
  assert.equal(response.status, 201);
});
