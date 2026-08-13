import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { WebhookEndpoint } from '../src/models/WebhookEndpoint.js';
import { WebhookDelivery } from '../src/models/WebhookDelivery.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { signPayload, queueEvent, deliverOne, serializeMessage } from '../src/lib/outboundWebhooks.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-outbound-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgCookie;
let org;
let otherOrg;

// A real HTTP server rather than a stubbed fetch — the headers, the body
// framing, and the signature all have to survive an actual request for this
// feature to be worth anything.
let receiver;
let receiverUrl;
const received = [];
let receiverStatus = 200;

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

function api(path, { method = 'GET', cookie = adminCookie, body } = {}) {
  return fetch(`${baseUrl}/api/webhook-endpoints${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
}

async function makeEndpoint(overrides = {}) {
  return WebhookEndpoint.create({
    organizationId: org.id,
    label: 'Partner CRM',
    url: receiverUrl,
    secretEncrypted: encryptSecret('whsec_test_secret'),
    ...overrides
  });
}

test.before(async () => {
  await connectDb(mongoUri);
  await User.init();

  const plan = await Plan.create({
    key: 'outbound-test-plan',
    name: 'Outbound Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });

  org = await Organization.create({ name: 'Outbound Org', planId: plan.id, subscriptionStatus: 'active' });
  otherOrg = await Organization.create({ name: 'Other Outbound Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@out.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@out.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@otherout.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.writeHead(receiverStatus, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });
  });
  receiver.listen(0);
  await new Promise((resolve) => receiver.once('listening', resolve));
  receiverUrl = `http://127.0.0.1:${receiver.address().port}/hooks/cif`;

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@out.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@out.local', 'ViewerPass123');
  otherOrgCookie = await loginAs('admin@otherout.local', 'OtherPass123');
});

test.beforeEach(async () => {
  received.length = 0;
  receiverStatus = 200;
  await WebhookEndpoint.deleteMany({});
  await WebhookDelivery.deleteMany({});
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => receiver.close(resolve));
});

/* ---------------------------------------------------------------- signing */

test('the signature covers the timestamp as well as the body', () => {
  const secret = 'whsec_abc';
  const body = JSON.stringify({ type: 'message.inbound' });

  const expected = crypto.createHmac('sha256', secret).update(`1700000000.${body}`).digest('hex');
  assert.equal(signPayload({ secret, timestamp: 1700000000, body }), expected);

  // A replayed body under a different timestamp must not verify — that's the
  // whole reason the timestamp is inside the signed string.
  assert.notEqual(signPayload({ secret, timestamp: 1700000001, body }), expected);
});

test('a tampered body produces a different signature', () => {
  const secret = 'whsec_abc';
  const original = signPayload({ secret, timestamp: 1, body: '{"amount":10}' });
  const tampered = signPayload({ secret, timestamp: 1, body: '{"amount":9000}' });
  assert.notEqual(original, tampered);
});

/* --------------------------------------------------------------- fan-out */

test('an event is queued once per subscribed endpoint', async () => {
  const first = await makeEndpoint({ label: 'CRM A' });
  const second = await makeEndpoint({ label: 'CRM B' });
  await makeEndpoint({ label: 'Not subscribed', eventTypes: ['message.failed'] });

  const deliveries = await queueEvent({
    organizationId: org.id,
    eventType: 'message.inbound',
    data: { id: 'msg_1', status: 'delivered' }
  });

  assert.equal(deliveries.length, 2);
  const endpointIds = deliveries.map((delivery) => String(delivery.endpointId)).sort();
  assert.deepEqual(endpointIds, [first.id, second.id].sort());

  // Two partners seeing the same event should see the same event id for it.
  assert.equal(new Set(deliveries.map((delivery) => delivery.eventId)).size, 1);
});

test('message.status only reaches endpoints subscribed to that status', async () => {
  await makeEndpoint({ label: 'Outcomes only', eventTypes: ['message.status'], statuses: ['delivered', 'failed'] });
  const everything = await makeEndpoint({
    label: 'Wants read receipts',
    eventTypes: ['message.status'],
    statuses: ['sent', 'delivered', 'read', 'failed']
  });

  const readEvent = await queueEvent({
    organizationId: org.id,
    eventType: 'message.status',
    data: { id: 'msg_1', status: 'read' }
  });
  assert.equal(readEvent.length, 1, 'only the endpoint that asked for read should get it');
  assert.equal(String(readEvent[0].endpointId), everything.id);

  const deliveredEvent = await queueEvent({
    organizationId: org.id,
    eventType: 'message.status',
    data: { id: 'msg_1', status: 'delivered' }
  });
  assert.equal(deliveredEvent.length, 2, 'both endpoints asked for delivered');
});

test('a disabled endpoint receives nothing', async () => {
  await makeEndpoint({ enabled: false });
  const deliveries = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  assert.equal(deliveries.length, 0);
});

test('an event never crosses into another organization', async () => {
  await makeEndpoint({ organizationId: otherOrg.id, label: 'Other org CRM' });
  const deliveries = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  assert.equal(deliveries.length, 0);
});

/* -------------------------------------------------------------- delivery */

test('a delivered event arrives signed, and the signature verifies end to end', async () => {
  const endpoint = await makeEndpoint();
  const [queued] = await queueEvent({
    organizationId: org.id,
    eventType: 'message.inbound',
    data: { id: 'msg_1', from: '+919876543210', payload: { text: 'is this still available?' } }
  });

  const delivery = await deliverOne(queued._id);

  assert.equal(delivery.status, 'delivered');
  assert.equal(delivery.responseStatus, 200);
  assert.equal(received.length, 1);

  const { headers, body } = received[0];
  assert.equal(headers['x-cif-event'], 'message.inbound');
  assert.equal(headers['x-cif-delivery'], delivery.eventId);
  assert.ok(headers['x-cif-timestamp'], 'timestamp header is required to verify');

  // Verify exactly the way a partner would.
  const expected = signPayload({ secret: 'whsec_test_secret', timestamp: headers['x-cif-timestamp'], body });
  assert.equal(headers['x-cif-signature'], `sha256=${expected}`);

  const parsed = JSON.parse(body);
  assert.equal(parsed.type, 'message.inbound');
  assert.equal(parsed.data.payload.text, 'is this still available?');
  assert.equal(parsed.organizationId, org.id);

  const refreshed = await WebhookEndpoint.findById(endpoint.id);
  assert.equal(refreshed.lastStatus, 'delivered');
  assert.equal(refreshed.consecutiveFailures, 0);
});

test('a 500 schedules a retry rather than giving up', async () => {
  await makeEndpoint();
  receiverStatus = 500;

  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  const delivery = await deliverOne(queued._id);

  assert.equal(delivery.status, 'pending', 'still pending, so the sweeper picks it up again');
  assert.equal(delivery.attempt, 1);
  assert.match(delivery.error, /500/);

  const waitMs = delivery.nextAttemptAt.getTime() - Date.now();
  assert.ok(waitMs > 5_000 && waitMs <= 10_000, `first retry should be ~10s away, got ${waitMs}ms`);
  assert.equal(delivery.attempts.length, 1, 'each attempt is recorded for the delivery log');
});

test('a delivery gives up after its last attempt', async () => {
  await makeEndpoint();
  receiverStatus = 503;

  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  // Start on the final attempt rather than waiting out the real backoff.
  await WebhookDelivery.updateOne({ _id: queued._id }, { attempt: 5, maxAttempts: 6 });

  const delivery = await deliverOne(queued._id);
  assert.equal(delivery.status, 'failed');
  assert.equal(delivery.attempt, 6);
});

test('a claimed delivery is not sent twice', async () => {
  await makeEndpoint();
  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });

  const first = await deliverOne(queued._id);
  assert.equal(first.status, 'delivered');

  // The row is no longer 'pending', so a second worker gets nothing to do.
  const second = await deliverOne(queued._id);
  assert.equal(second, null);
  assert.equal(received.length, 1, 'the partner must not see the same event twice from one delivery');
});

test('an endpoint that keeps failing is disabled instead of being hammered forever', async () => {
  const endpoint = await makeEndpoint();
  receiverStatus = 500;

  for (let i = 0; i < 15; i += 1) {
    const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: `msg_${i}` } });
    // Each event is a fresh delivery, so this is 15 consecutive failures on the
    // endpoint rather than one delivery retrying.
    if (queued) await deliverOne(queued._id);
  }

  const refreshed = await WebhookEndpoint.findById(endpoint.id);
  assert.equal(refreshed.enabled, false);
  assert.ok(refreshed.autoDisabledAt);
  assert.ok(refreshed.consecutiveFailures >= 15);
});

test('a success clears the failure streak', async () => {
  const endpoint = await makeEndpoint({ consecutiveFailures: 7, lastStatus: 'failed', lastError: 'boom' });

  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  await deliverOne(queued._id);

  const refreshed = await WebhookEndpoint.findById(endpoint.id);
  assert.equal(refreshed.consecutiveFailures, 0);
  assert.equal(refreshed.lastError, undefined);
});

test('serializeMessage carries what a CRM needs and nothing internal', () => {
  const data = serializeMessage({
    _id: 'abc123',
    direction: 'inbound',
    providerType: 'whatsapp',
    status: 'delivered',
    type: 'text',
    fromAddress: '+919876543210',
    payload: { text: 'hello' },
    organizationId: 'should-not-appear',
    sentByUserId: 'should-not-appear'
  });

  assert.equal(data.id, 'abc123');
  assert.equal(data.from, '+919876543210');
  assert.equal(data.to, null);
  assert.equal(data.organizationId, undefined, 'the org is on the envelope, not repeated in the data');
  assert.equal(data.sentByUserId, undefined, 'internal user ids are not a partner concern');
});

/* ------------------------------------------------------------------- API */

test('an admin can register an endpoint and gets the secret once inline', async () => {
  const response = await api('/', {
    method: 'POST',
    body: { label: 'Partner CRM', url: receiverUrl, eventTypes: ['message.inbound'], statuses: ['delivered'] }
  });
  assert.equal(response.status, 201);

  const body = await response.json();
  assert.ok(body.secret.startsWith('whsec_'));
  assert.equal(body.enabled, true);

  // ...but it never appears again in a listing.
  const listed = await (await api('/')).json();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].secret, undefined);
  assert.equal(listed[0].secretEncrypted, undefined);
});

test('a plain http url is rejected unless it is localhost', async () => {
  const remote = await api('/', { method: 'POST', body: { label: 'Insecure', url: 'http://crm.example.com/hooks' } });
  assert.equal(remote.status, 400);
  assert.match((await remote.json()).error, /https/);

  const local = await api('/', { method: 'POST', body: { label: 'Local dev', url: 'http://localhost:9099/hooks' } });
  assert.equal(local.status, 201, 'developing against a local receiver has to stay possible');

  const nonsense = await api('/', { method: 'POST', body: { label: 'Bad', url: 'not-a-url' } });
  assert.equal(nonsense.status, 400);
});

test('subscribing to message.status with no statuses is rejected', async () => {
  const response = await api('/', {
    method: 'POST',
    body: { label: 'Silent', url: receiverUrl, eventTypes: ['message.status'], statuses: [] }
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /at least one status/);
});

test('an unknown event type is rejected rather than silently ignored', async () => {
  const response = await api('/', {
    method: 'POST',
    body: { label: 'Typo', url: receiverUrl, eventTypes: ['message.recieved'] }
  });
  assert.equal(response.status, 400);
});

test('viewers can read endpoints but not change them', async () => {
  const endpoint = await makeEndpoint();

  assert.equal((await api('/', { cookie: viewerCookie })).status, 200);
  assert.equal((await api('/', { method: 'POST', cookie: viewerCookie, body: { label: 'x', url: receiverUrl } })).status, 403);
  assert.equal((await api(`/${endpoint.id}`, { method: 'PATCH', cookie: viewerCookie, body: { enabled: false } })).status, 403);
  assert.equal((await api(`/${endpoint.id}`, { method: 'DELETE', cookie: viewerCookie })).status, 403);
  assert.equal((await api(`/${endpoint.id}/secret`, { cookie: viewerCookie })).status, 403);
});

test('the signing secret can be revealed and rotated', async () => {
  const endpoint = await makeEndpoint();

  const revealed = await (await api(`/${endpoint.id}/secret`)).json();
  assert.equal(revealed.secret, 'whsec_test_secret');

  const rotated = await (await api(`/${endpoint.id}/rotate-secret`, { method: 'POST' })).json();
  assert.notEqual(rotated.secret, 'whsec_test_secret');
  assert.match(rotated.warning, /old secret/);

  const revealedAgain = await (await api(`/${endpoint.id}/secret`)).json();
  assert.equal(revealedAgain.secret, rotated.secret);
});

test('re-enabling an endpoint clears the failure streak that disabled it', async () => {
  const endpoint = await makeEndpoint({ enabled: false, consecutiveFailures: 15, autoDisabledAt: new Date(), lastError: 'boom' });

  const body = await (await api(`/${endpoint.id}`, { method: 'PATCH', body: { enabled: true } })).json();
  assert.equal(body.enabled, true);
  assert.equal(body.consecutiveFailures, 0);
  assert.equal(body.autoDisabledAt, null);
});

test('the test button delivers immediately and reports what the endpoint said', async () => {
  const endpoint = await makeEndpoint({ eventTypes: ['message.failed'] });

  // A ping ignores the subscription — the partner is asking about this URL.
  const body = await (await api(`/${endpoint.id}/test`, { method: 'POST' })).json();
  assert.equal(body.status, 'delivered');
  assert.equal(body.responseStatus, 200);
  assert.equal(received.length, 1);
  assert.equal(received[0].headers['x-cif-event'], 'ping');
});

test('a test against a broken endpoint reports the failure instead of throwing', async () => {
  const endpoint = await makeEndpoint();
  receiverStatus = 500;

  const response = await api(`/${endpoint.id}/test`, { method: 'POST' });
  assert.equal(response.status, 200, 'the request succeeded; it is the endpoint that failed');

  const body = await response.json();
  assert.equal(body.responseStatus, 500);
  assert.match(body.error, /500/);
});

test('deliveries are listed and can be replayed', async () => {
  const endpoint = await makeEndpoint();
  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  await deliverOne(queued._id);

  const listed = await (await api(`/${endpoint.id}/deliveries`)).json();
  assert.equal(listed.total, 1);
  assert.equal(listed.deliveries[0].status, 'delivered');

  const replayed = await (await api(`/deliveries/${queued._id}/replay`, { method: 'POST' })).json();
  assert.equal(replayed.status, 'pending');
  assert.equal(replayed.attempt, 0, 'a replay gets the full retry schedule again');
});

test('one organization cannot see or touch another organization\'s endpoints', async () => {
  const endpoint = await makeEndpoint();
  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });

  assert.equal((await api(`/${endpoint.id}`, { method: 'PATCH', cookie: otherOrgCookie, body: { enabled: false } })).status, 404);
  assert.equal((await api(`/${endpoint.id}/secret`, { cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/${endpoint.id}/deliveries`, { cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/deliveries/${queued._id}/replay`, { method: 'POST', cookie: otherOrgCookie })).status, 404);

  const listed = await (await api('/', { cookie: otherOrgCookie })).json();
  assert.equal(listed.length, 0);
});

test('deleting an endpoint takes its queued deliveries with it', async () => {
  const endpoint = await makeEndpoint();
  await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  assert.equal(await WebhookDelivery.countDocuments({ endpointId: endpoint.id }), 1);

  assert.equal((await api(`/${endpoint.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(await WebhookDelivery.countDocuments({ endpointId: endpoint.id }), 0);
});
