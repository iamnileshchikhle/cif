import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { Provider } from '../src/models/Provider.js';
import { Credential } from '../src/models/Credential.js';
import { Message } from '../src/models/Message.js';
import { Conversation } from '../src/models/Conversation.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { recordInbound, recordOutbound, isWindowOpen, SESSION_WINDOW_MS } from '../src/lib/conversations.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-conversations-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgCookie;
let org;
let otherOrg;
let waCredential;
let smsCredential;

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
  return fetch(`${baseUrl}/api/conversations${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
}

// Builds the message row the webhook receiver or the send path would have
// written, then runs it through the same conversation bookkeeping they use.
async function inbound(credential, from, text, at = new Date()) {
  const message = await Message.create({
    organizationId: org.id,
    providerId: credential.providerId,
    credentialId: credential.id,
    providerType: credential.providerType ?? 'whatsapp',
    direction: 'inbound',
    fromAddress: from,
    type: 'text',
    payload: { text: { body: text } },
    status: 'delivered',
    createdAt: at
  });
  return recordInbound(message);
}

async function outbound(credential, to, text, at = new Date()) {
  const message = await Message.create({
    organizationId: org.id,
    providerId: credential.providerId,
    credentialId: credential.id,
    providerType: credential.providerType ?? 'whatsapp',
    direction: 'outbound',
    toAddress: to,
    type: 'text',
    payload: { text },
    status: 'sent',
    createdAt: at
  });
  return recordOutbound(message);
}

test.before(async () => {
  await connectDb(mongoUri);
  await User.init();
  await Conversation.init();

  const plan = await Plan.create({
    key: 'conversations-test-plan',
    name: 'Conversations Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });

  org = await Organization.create({ name: 'Inbox Org', planId: plan.id, subscriptionStatus: 'active' });
  otherOrg = await Organization.create({ name: 'Other Inbox Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@inbox.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@inbox.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@otherinbox.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const waProvider = await Provider.create({ organizationId: org.id, name: 'WA Line', type: 'whatsapp' });
  waCredential = await Credential.create({
    organizationId: org.id,
    providerId: waProvider.id,
    name: 'WA Line',
    config: { phoneNumberId: '123' },
    secrets: new Map([['accessToken', encryptSecret('t')]])
  });
  waCredential.providerType = 'whatsapp';

  const smsProvider = await Provider.create({ organizationId: org.id, name: 'SMS Line', type: 'sms' });
  smsCredential = await Credential.create({
    organizationId: org.id,
    providerId: smsProvider.id,
    name: 'SMS Line',
    config: { accountSid: 'AC1', fromNumber: '+15550100' },
    secrets: new Map([['authToken', encryptSecret('t')]])
  });
  smsCredential.providerType = 'sms';

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@inbox.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@inbox.local', 'ViewerPass123');
  otherOrgCookie = await loginAs('admin@otherinbox.local', 'OtherPass123');
});

test.beforeEach(async () => {
  await Conversation.deleteMany({});
  await Message.deleteMany({});
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
});

/* --------------------------------------------------------- bookkeeping */

test('a reply from someone new opens a thread', async () => {
  const conversation = await inbound(waCredential, '919876543210', 'is this still available?');

  assert.equal(conversation.contact, '919876543210');
  assert.equal(conversation.unreadCount, 1);
  assert.equal(conversation.lastDirection, 'inbound');
  assert.equal(conversation.lastMessagePreview, 'is this still available?', 'the preview unwraps Meta\'s { body } shape');
  assert.ok(conversation.lastInboundAt);
});

test('further messages bump the same thread rather than making new ones', async () => {
  await inbound(waCredential, '919876543210', 'first');
  await inbound(waCredential, '919876543210', 'second');

  const conversations = await Conversation.find({ organizationId: org.id });
  assert.equal(conversations.length, 1);
  assert.equal(conversations[0].unreadCount, 2);
  assert.equal(conversations[0].lastMessagePreview, 'second');
});

test('the same number on two lines is two threads', async () => {
  // Which line they reached us on matters — replying down the wrong one would
  // come from a number they have never seen.
  await inbound(waCredential, '919876543210', 'on whatsapp');
  await inbound(smsCredential, '919876543210', 'on sms');

  assert.equal(await Conversation.countDocuments({ organizationId: org.id }), 2);
});

test('our own replies bump the thread but never mark it unread', async () => {
  await inbound(waCredential, '919876543210', 'hello?');
  const conversation = await outbound(waCredential, '919876543210', 'Yes — in stock.');

  assert.equal(conversation.unreadCount, 1, 'our reply must not add to what we owe');
  assert.equal(conversation.lastDirection, 'outbound');
  assert.equal(conversation.lastMessagePreview, 'Yes — in stock.');
});

test('an outbound message to someone new opens a thread too', async () => {
  // Compose can start a conversation; the Inbox should show it.
  const conversation = await outbound(waCredential, '919999000011', 'Your order shipped.');

  assert.equal(conversation.contact, '919999000011');
  assert.equal(conversation.unreadCount, 0);
  assert.equal(conversation.lastInboundAt, undefined, 'they have not written to us, so no window is open');
});

/* ------------------------------------------------------- 24-hour window */

test('the window is open only for 24 hours after their last message', () => {
  const now = Date.now();

  assert.equal(isWindowOpen({ providerType: 'whatsapp', lastInboundAt: new Date(now - 60_000) }, now), true);
  assert.equal(isWindowOpen({ providerType: 'whatsapp', lastInboundAt: new Date(now - SESSION_WINDOW_MS + 1000) }, now), true);
  assert.equal(isWindowOpen({ providerType: 'whatsapp', lastInboundAt: new Date(now - SESSION_WINDOW_MS - 1000) }, now), false);
  assert.equal(isWindowOpen({ providerType: 'whatsapp', lastInboundAt: null }, now), false, 'they have never written to us');
});

test('only WhatsApp has a window — the other channels are always open', () => {
  const stale = { lastInboundAt: new Date(Date.now() - 10 * SESSION_WINDOW_MS) };
  for (const providerType of ['sms', 'email', 'telegram']) {
    assert.equal(isWindowOpen({ ...stale, providerType }), true, `${providerType} should not be gated`);
  }
});

/* -------------------------------------------------------------- routes */

test('the inbox lists threads newest first, with an unread total', async () => {
  await inbound(waCredential, '919876543210', 'older', new Date(Date.now() - 60_000));
  await inbound(smsCredential, '15550111', 'newer');

  const body = await (await api('/')).json();
  assert.equal(body.conversations.length, 2);
  assert.equal(body.conversations[0].contact, '15550111', 'most recent first');
  assert.equal(body.unreadTotal, 2);
});

test('the list can be filtered by channel, unread, and search', async () => {
  await inbound(waCredential, '919876543210', 'about the blue one');
  await inbound(smsCredential, '15550111', 'about delivery');

  assert.equal((await (await api('/?providerType=sms')).json()).conversations.length, 1);
  assert.equal((await (await api('/?search=blue')).json()).conversations.length, 1);
  assert.equal((await (await api('/?search=919876')).json()).conversations.length, 1);

  const [first] = (await (await api('/')).json()).conversations;
  await api(`/${first.id}/read`, { method: 'POST' });
  assert.equal((await (await api('/?unread=true')).json()).conversations.length, 1);
});

test('a thread returns both directions, oldest first', async () => {
  await inbound(waCredential, '919876543210', 'is this available?', new Date(Date.now() - 120_000));
  await outbound(waCredential, '919876543210', 'Yes it is', new Date(Date.now() - 60_000));
  await inbound(waCredential, '919876543210', 'great, I will take it');
  // A different contact's message must not leak into this thread.
  await inbound(waCredential, '919000000000', 'unrelated');

  const [conversation] = (await (await api('/?search=919876')).json()).conversations;
  const body = await (await api(`/${conversation.id}/messages`)).json();

  assert.equal(body.messages.length, 3);
  assert.equal(body.messages[0].payload.text.body, 'is this available?', 'threads read oldest at the top');
  assert.equal(body.messages[2].payload.text.body, 'great, I will take it');
  assert.deepEqual(
    body.messages.map((m) => m.direction),
    ['inbound', 'outbound', 'inbound']
  );
});

test('opening a thread clears its unread count', async () => {
  await inbound(waCredential, '919876543210', 'one');
  await inbound(waCredential, '919876543210', 'two');

  const [conversation] = (await (await api('/')).json()).conversations;
  assert.equal(conversation.unreadCount, 2);

  const read = await (await api(`/${conversation.id}/read`, { method: 'POST' })).json();
  assert.equal(read.unreadCount, 0);
  assert.equal((await (await api('/')).json()).unreadTotal, 0);
});

test('marking read twice at once does not conflict', async () => {
  // Two panes, a poll and a click can all fire this at the same moment. A
  // read-then-save loses that race with a Mongoose version conflict, which
  // surfaced as a 500 the moment a conversation was opened.
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  const results = await Promise.all(
    Array.from({ length: 5 }, () => api(`/${conversation.id}/read`, { method: 'POST' }))
  );

  assert.deepEqual([...new Set(results.map((r) => r.status))], [200], 'every concurrent read should succeed');
  assert.equal((await Conversation.findById(conversation.id)).unreadCount, 0);
});

test('a stale WhatsApp thread refuses a free-form reply and says why', async () => {
  await inbound(waCredential, '919876543210', 'hello', new Date(Date.now() - SESSION_WINDOW_MS - 60_000));
  const [conversation] = (await (await api('/')).json()).conversations;

  assert.equal(conversation.windowOpen, false);

  const response = await api(`/${conversation.id}/reply`, { method: 'POST', body: { text: 'Sorry for the delay!' } });
  assert.equal(response.status, 409, 'the request is fine — the conversation state is what blocks it');

  const body = await response.json();
  assert.match(body.error, /approved template/);
  assert.equal(await Message.countDocuments({ direction: 'outbound' }), 0, 'nothing should have been attempted');
});

test('a stale SMS thread still accepts a reply', async () => {
  await inbound(smsCredential, '15550111', 'hello', new Date(Date.now() - 10 * SESSION_WINDOW_MS));
  const [conversation] = (await (await api('/')).json()).conversations;

  assert.equal(conversation.windowOpen, true);

  // Twilio will reject the fake credential, but that's a 502 from the provider
  // rather than the 409 the window check produces — which is the distinction
  // being asserted here.
  const response = await api(`/${conversation.id}/reply`, { method: 'POST', body: { text: 'Sorry for the delay!' } });
  assert.notEqual(response.status, 409, 'SMS has no 24-hour window');
});

test('a reply goes back down the line it arrived on', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  // The credential and recipient come from the thread, so a caller cannot
  // redirect a reply somewhere else by putting it in the body.
  await api(`/${conversation.id}/reply`, {
    method: 'POST',
    body: { text: 'hello back', to: '910000000000', credentialId: smsCredential.id }
  });

  const sent = await Message.findOne({ direction: 'outbound' });
  assert.equal(sent.toAddress, '919876543210', 'the recipient came from the thread, not the body');
  assert.equal(String(sent.credentialId), waCredential.id, 'and so did the line');
});

/* ------------------------------------------------------------- handling */

test('a conversation starts open and can be closed and reopened', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;
  assert.equal(conversation.status, 'open', 'a new thread needs someone by default');

  const closed = await (await api(`/${conversation.id}`, { method: 'PATCH', body: { status: 'closed' } })).json();
  assert.equal(closed.status, 'closed');

  // Closing is a decision, not a side effect of reading — the unread count
  // and the status move independently.
  assert.equal((await (await api('/?status=open')).json()).conversations.length, 0);
  assert.equal((await (await api('/?status=closed')).json()).conversations.length, 1);

  const reopened = await (await api(`/${conversation.id}`, { method: 'PATCH', body: { status: 'open' } })).json();
  assert.equal(reopened.status, 'open');
});

test('priority and tags are validated, not just stored', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  const good = await (await api(`/${conversation.id}`, {
    method: 'PATCH',
    body: { priority: 'high', tags: ['refund', ' vip ', 'refund', ''] }
  })).json();
  assert.equal(good.priority, 'high');
  assert.deepEqual(good.tags, ['refund', 'vip'], 'tags are trimmed and deduped, and blanks dropped');

  assert.equal((await api(`/${conversation.id}`, { method: 'PATCH', body: { priority: 'urgent' } })).status, 400);
  assert.equal((await api(`/${conversation.id}`, { method: 'PATCH', body: { status: 'archived' } })).status, 400);
  assert.equal((await api(`/${conversation.id}`, { method: 'PATCH', body: { tags: 'refund' } })).status, 400);
});

test('a conversation can only be assigned to someone in the organization', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  const me = await User.findOne({ email: 'admin@inbox.local' });
  const stranger = await User.findOne({ email: 'admin@otherinbox.local' });

  const assigned = await (await api(`/${conversation.id}`, { method: 'PATCH', body: { assignedToUserId: me.id } })).json();
  assert.equal(String(assigned.assignedToUserId), me.id);

  // Assigning across organizations would put the thread in front of someone
  // who cannot open it.
  const response = await api(`/${conversation.id}`, { method: 'PATCH', body: { assignedToUserId: stranger.id } });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /not in this organization/);

  const cleared = await (await api(`/${conversation.id}`, { method: 'PATCH', body: { assignedToUserId: null } })).json();
  assert.equal(cleared.assignedToUserId, null);
});

test('notes are recorded against the conversation and never sent', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  const withNote = await (await api(`/${conversation.id}/notes`, {
    method: 'POST',
    body: { body: 'Refunded on the 4th — waiting on the courier.' }
  })).json();

  assert.equal(withNote.notes.length, 1);
  assert.match(withNote.notes[0].body, /Refunded/);
  assert.equal(withNote.notes[0].authorName, 'admin@inbox.local', 'a note says who wrote it');

  assert.equal(await Message.countDocuments({ direction: 'outbound' }), 0, 'a note is not a message');
  assert.equal((await api(`/${conversation.id}/notes`, { method: 'POST', body: { body: '   ' } })).status, 400);
});

test('the list carries the team, so assignment can show a person', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const body = await (await api('/')).json();

  assert.ok(body.teammates.length >= 2);
  assert.ok(body.teammates.every((mate) => mate.id && mate.name));
  assert.equal(body.openTotal, 1);
});

test('viewers can read the inbox but not reply', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  assert.equal((await api('/', { cookie: viewerCookie })).status, 200);
  assert.equal((await api(`/${conversation.id}/messages`, { cookie: viewerCookie })).status, 200);
  assert.equal((await api(`/${conversation.id}/reply`, { method: 'POST', cookie: viewerCookie, body: { text: 'hi' } })).status, 403);
  assert.equal((await api(`/${conversation.id}`, { method: 'PATCH', cookie: viewerCookie, body: { status: 'closed' } })).status, 403);
  assert.equal((await api(`/${conversation.id}/notes`, { method: 'POST', cookie: viewerCookie, body: { body: 'x' } })).status, 403);
});

test('one organization cannot see or touch another\'s conversations', async () => {
  await inbound(waCredential, '919876543210', 'hi');
  const [conversation] = (await (await api('/')).json()).conversations;

  assert.equal((await (await api('/', { cookie: otherOrgCookie })).json()).conversations.length, 0);
  assert.equal((await api(`/${conversation.id}`, { cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/${conversation.id}/messages`, { cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/${conversation.id}/read`, { method: 'POST', cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/${conversation.id}/reply`, { method: 'POST', cookie: otherOrgCookie, body: { text: 'x' } })).status, 404);
  assert.equal((await api(`/${conversation.id}`, { method: 'PATCH', cookie: otherOrgCookie, body: { status: 'closed' } })).status, 404);
  assert.equal((await api(`/${conversation.id}/notes`, { method: 'POST', cookie: otherOrgCookie, body: { body: 'x' } })).status, 404);
});
