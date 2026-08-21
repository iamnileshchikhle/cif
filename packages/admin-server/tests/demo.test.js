import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { CONNECTORS } from 'cif';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { Provider } from '../src/models/Provider.js';
import { Credential } from '../src/models/Credential.js';
import { Message } from '../src/models/Message.js';
import { Conversation } from '../src/models/Conversation.js';
import { Connection } from '../src/models/Connection.js';
import { Flow } from '../src/models/Flow.js';
import { FlowRun } from '../src/models/FlowRun.js';
import { instantiateProvider } from '../src/lib/providerOptions.js';
import { sendMessage } from '../src/lib/sendMessage.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');
process.env.SESSION_SECRET ||= 'demo-test-secret';

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-demo-test';

// Every channel that can be demonstrated. The point of demo mode is breadth,
// so the test asserts breadth rather than picking a favourite.
const DEMOABLE = Object.entries(CONNECTORS)
  .filter(([, connector]) => connector.messageProviderType)
  .map(([key]) => key);

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let org;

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
  return fetch(`${baseUrl}/api/connections${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
}

test.before(async () => {
  await connectDb(mongoUri);
  await User.init();
  await Connection.init();

  const plan = await Plan.create({
    key: 'demo-test-plan',
    name: 'Demo Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });

  org = await Organization.create({ name: 'Demo Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@demo.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@demo.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });

  const app = createApp({ sessionSecret: process.env.SESSION_SECRET, clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@demo.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@demo.local', 'ViewerPass123');
});

test.beforeEach(async () => {
  await Promise.all([
    Connection.deleteMany({}),
    Credential.deleteMany({}),
    Provider.deleteMany({}),
    Message.deleteMany({}),
    Conversation.deleteMany({}),
    Flow.deleteMany({}),
    FlowRun.deleteMany({})
  ]);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

test('every channel can be demonstrated', async () => {
  assert.ok(DEMOABLE.length >= 10, `expected the full set of channels, got ${DEMOABLE.length}`);

  for (const connector of DEMOABLE) {
    const response = await api(`/${connector}/demo`, { method: 'POST' });
    assert.equal(response.status, 201, `${connector} should be demoable`);

    const body = await response.json();
    assert.equal(body.isDemo, true, `${connector} demo must be marked as one`);
  }

  assert.equal(await Connection.countDocuments({ organizationId: org.id, isDemo: true }), DEMOABLE.length);
});

test('a demo connection creates a channel the rest of the console can see', async () => {
  await api('/tiktok/demo', { method: 'POST' });

  const provider = await Provider.findOne({ organizationId: org.id, type: 'tiktok' });
  assert.ok(provider, 'a provider row is what makes it appear on Providers and Compose');

  const credential = await Credential.findOne({ providerId: provider._id });
  assert.ok(credential);
  assert.equal(credential.config.demo, true);
  assert.equal(credential.secrets.size, 0, 'a demo has no secrets to leak');
});

test('starting the same demo twice does not stack up connections', async () => {
  await api('/instagram/demo', { method: 'POST' });
  await api('/instagram/demo', { method: 'POST' });

  assert.equal(await Connection.countDocuments({ connector: 'instagram' }), 1);
  assert.equal(await Provider.countDocuments({ type: 'instagram' }), 1);
});

/* ------------------------------------------------------- the honesty guards */

test('a demo send never leaves the machine, and says so', async () => {
  await api('/twitter/demo', { method: 'POST' });
  const provider = await Provider.findOne({ type: 'twitter' });
  const credential = await Credential.findOne({ providerId: provider._id });

  // There is no real X integration at all — if this reached a network, it
  // could only be by accident, and that is exactly what must not happen.
  const instance = instantiateProvider(credential, 'twitter');
  assert.equal(instance.constructor.name, 'DemoProvider');

  const result = await instance.send({ to: '@someone', text: 'hello' });
  assert.equal(result.demo, true);
  assert.match(result.messageId, /^demo\./);
  assert.match(result.raw.note, /Nothing was sent/);
});

test('a real credential is never routed to the demo provider', async () => {
  // The inverse mistake — quietly swallowing real sends — would be worse.
  const provider = await Provider.create({ organizationId: org.id, type: 'telegram', name: 'Real Bot' });
  const credential = await Credential.create({
    organizationId: org.id,
    providerId: provider.id,
    config: {},
    secrets: new Map()
  });

  assert.equal(instantiateProvider(credential, 'telegram').constructor.name, 'TelegramProvider');
});

test('messages cannot be simulated onto a real connection', async () => {
  const connection = await Connection.create({
    organizationId: org.id,
    connector: 'instagram',
    externalAccountId: 'real-account',
    externalAccountName: 'A Real Account',
    accessTokenEncrypted: 'x',
    isDemo: false
  });

  const response = await api(`/${connection.id}/simulate`, { method: 'POST', body: { text: 'fake' } });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /only be simulated on a demo/);
  assert.equal(await Message.countDocuments({}), 0, 'inventing history in a real inbox would be corruption');
});

/* ------------------------------------------------------- the demo end to end */

test('a simulated message opens a conversation with a believable person', async () => {
  const demo = await (await api('/instagram/demo', { method: 'POST' })).json();

  const response = await api(`/${demo.id}/simulate`, { method: 'POST' });
  assert.equal(response.status, 201);

  const body = await response.json();
  assert.ok(body.contact, 'it needs someone to be from');

  const conversation = await Conversation.findById(body.conversationId);
  assert.equal(conversation.providerType, 'instagram');
  assert.equal(conversation.unreadCount, 1);
  assert.ok(conversation.contactName.length > 0, 'a demo full of "test 1" is not worth showing anyone');
  assert.ok(conversation.lastMessagePreview.length > 0);
});

test('a simulated message can carry the exact words you want to show', async () => {
  const demo = await (await api('/youtube/demo', { method: 'POST' })).json();

  await api(`/${demo.id}/simulate`, { method: 'POST', body: { from: 'UCdemo', text: 'Great video! Do you ship to India?' } });

  const message = await Message.findOne({ providerType: 'youtube' });
  assert.equal(message.fromAddress, 'UCdemo');
  assert.equal(message.payload.text.body, 'Great video! Do you ship to India?');
  assert.equal(message.payload.demo, true);
});

test('a simulated message runs flows, exactly as a real one would', async () => {
  // This is the whole point: the demo has to demonstrate the product, not a
  // painted picture of it.
  const demo = await (await api('/tiktok/demo', { method: 'POST' })).json();
  const provider = await Provider.findOne({ type: 'tiktok' });
  const credential = await Credential.findOne({ providerId: provider._id });

  await Flow.create({
    organizationId: org.id,
    name: 'Auto-reply to pricing questions',
    enabled: true,
    trigger: { type: 'message.inbound', config: { match: 'contains', keywords: ['price'] } },
    actions: [{ type: 'send.text', config: { text: 'Thanks {{contact}} — our pricing starts at ₹499.' } }]
  });

  await api(`/${demo.id}/simulate`, { method: 'POST', body: { text: 'what is the price?' } });

  // The flow fires in the background, so wait for its run to land.
  let run = null;
  for (let i = 0; i < 40 && !run; i += 1) {
    run = await FlowRun.findOne({ organizationId: org.id });
    if (!run) await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.ok(run, 'the flow should have run on the simulated message');
  assert.equal(run.status, 'completed');

  const reply = await Message.findOne({ direction: 'outbound', providerType: 'tiktok' });
  assert.ok(reply, 'and the auto-reply should be in the thread');
  assert.match(reply.payload.text, /pricing starts/);
  assert.ok(reply.sentByFlowId, 'marked as flow-sent, so it cannot trigger further flows');
  assert.equal(reply.status, 'sent');

  await credential.deleteOne();
});

test('a demo channel can be sent through from Compose', async () => {
  await api('/linkedin/demo', { method: 'POST' });
  const provider = await Provider.findOne({ type: 'linkedin' });
  const credential = await Credential.findOne({ providerId: provider._id });

  const message = await sendMessage({
    organizationId: org.id,
    body: { credentialId: credential.id, to: 'urn:li:person:demo', type: 'text', text: 'Hello from the demo' }
  });

  assert.equal(message.status, 'sent');
  assert.match(message.providerMessageId, /^demo\./);
});

test('demo connections are visible as demos in the listing', async () => {
  await api('/tiktok/demo', { method: 'POST' });

  const body = await (await api('/')).json();
  const connection = body.connections.find((entry) => entry.connector === 'tiktok');

  assert.equal(connection.isDemo, true);
  assert.match(connection.statusDetail, /Demo connection/);

  const tiktok = body.connectors.find((entry) => entry.key === 'tiktok');
  assert.equal(tiktok.real, false, 'the card must not offer a sign-in that does not exist');
  assert.equal(tiktok.configured, false);
  assert.equal(tiktok.demoAvailable, true);
});

test('the profile gathers one account into one answer', async () => {
  // The facts here already exist across Credentials, Messages, Inbox and Flows.
  // Gathering them is what makes "is this channel healthy?" one glance.
  const demo = await (await api('/instagram/demo', { method: 'POST' })).json();

  await Flow.create({
    organizationId: org.id,
    name: 'Instagram only',
    enabled: true,
    trigger: { type: 'message.inbound', config: { match: 'any' } },
    providerType: 'instagram',
    actions: [{ type: 'http.request', config: { url: 'http://127.0.0.1:1/x' } }]
  });
  await Flow.create({
    organizationId: org.id,
    name: 'Every channel',
    enabled: false,
    trigger: { type: 'message.inbound', config: { match: 'any' } },
    actions: [{ type: 'http.request', config: { url: 'http://127.0.0.1:1/x' } }]
  });
  await Flow.create({
    organizationId: org.id,
    name: 'Telegram only',
    enabled: true,
    trigger: { type: 'message.inbound', config: { match: 'any' } },
    providerType: 'telegram',
    actions: [{ type: 'http.request', config: { url: 'http://127.0.0.1:1/x' } }]
  });

  await api(`/${demo.id}/simulate`, { method: 'POST', body: { text: 'hello there' } });

  const profile = await (await api(`/${demo.id}/profile`)).json();

  assert.equal(profile.connection.isDemo, true);
  assert.equal(profile.connector.channel, 'instagram');
  assert.equal(profile.connector.sendImplemented, false, 'Instagram sending is not built yet');
  assert.equal(profile.channels.length, 1, 'the line this connection produced');

  assert.equal(profile.activity.received, 1);
  assert.equal(profile.activity.conversations, 1);
  assert.equal(profile.activity.unread, 1);
  assert.ok(profile.activity.lastMessageAt);

  // A flow scoped to another channel would never run here, so listing it would
  // be actively misleading.
  const names = profile.flows.map((flow) => flow.name).sort();
  assert.deepEqual(names, ['Every channel', 'Instagram only']);
});

test('the profile counts only this connection, not the whole organization', async () => {
  const instagram = await (await api('/instagram/demo', { method: 'POST' })).json();
  const tiktok = await (await api('/tiktok/demo', { method: 'POST' })).json();

  await api(`/${tiktok.id}/simulate`, { method: 'POST' });
  await api(`/${tiktok.id}/simulate`, { method: 'POST' });

  const igProfile = await (await api(`/${instagram.id}/profile`)).json();
  const ttProfile = await (await api(`/${tiktok.id}/profile`)).json();

  assert.equal(igProfile.activity.received, 0, "another channel's traffic must not leak in");
  assert.equal(ttProfile.activity.received, 2);
});

test('a profile is scoped to its organization', async () => {
  const demo = await (await api('/instagram/demo', { method: 'POST' })).json();

  const other = await Organization.create({ name: 'Nosy Org', planId: (await Plan.findOne()).id });
  await User.create({
    email: 'nosy@demo.local',
    passwordHash: await bcrypt.hash('NosyPass123', 10),
    role: 'admin',
    organizationId: other.id
  });
  const nosyCookie = await loginAs('nosy@demo.local', 'NosyPass123');

  assert.equal((await api(`/${demo.id}/profile`, { cookie: nosyCookie })).status, 404);
});

test('viewers can read a profile but not act on it', async () => {
  const demo = await (await api('/instagram/demo', { method: 'POST' })).json();
  assert.equal((await api(`/${demo.id}/profile`, { cookie: viewerCookie })).status, 200);
});

test('viewers cannot start demos or simulate messages', async () => {
  const demo = await (await api('/instagram/demo', { method: 'POST' })).json();

  assert.equal((await api('/tiktok/demo', { method: 'POST', cookie: viewerCookie })).status, 403);
  assert.equal((await api(`/${demo.id}/simulate`, { method: 'POST', cookie: viewerCookie })).status, 403);
});

test('an unknown connector cannot be demoed', async () => {
  assert.equal((await api('/myspace/demo', { method: 'POST' })).status, 404);
});
