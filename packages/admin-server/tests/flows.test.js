import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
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
import { Flow } from '../src/models/Flow.js';
import { FlowRun } from '../src/models/FlowRun.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { recordInbound } from '../src/lib/conversations.js';
import { dispatchToFlows, evaluateCondition, triggerMatches, buildContext } from '../src/lib/flowEngine.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-flows-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgCookie;
let org;
let otherOrg;
let plan;
let credential;

// A stand-in for the customer's own system, for the http.request action.
let receiver;
let receiverUrl;
const received = [];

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
  return fetch(`${baseUrl}/api/flows${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
}

function makeFlow(overrides = {}) {
  return Flow.create({
    organizationId: org.id,
    name: 'Test flow',
    enabled: true,
    trigger: { type: 'message.inbound', config: { match: 'any' } },
    actions: [{ type: 'http.request', config: { url: receiverUrl, method: 'POST' } }],
    ...overrides
  });
}

// Writes the message row the webhook receiver would have written, files it into
// a conversation, then runs the engine over it exactly as the receiver does.
async function customerSays(text, overrides = {}) {
  const message = await Message.create({
    organizationId: org.id,
    providerId: credential.providerId,
    credentialId: credential.id,
    providerType: 'whatsapp',
    direction: 'inbound',
    fromAddress: '919876543210',
    type: 'text',
    payload: { text: { body: text } },
    status: 'delivered',
    ...overrides
  });
  const conversation = await recordInbound(message);
  return dispatchToFlows({ organizationId: org.id, triggerType: 'message.inbound', message, conversation });
}

test.before(async () => {
  await connectDb(mongoUri);
  await User.init();
  await Conversation.init();

  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push(body);
      res.writeHead(200).end('ok');
    });
  });
  receiver.listen(0);
  await new Promise((resolve) => receiver.once('listening', resolve));
  receiverUrl = `http://127.0.0.1:${receiver.address().port}/hook`;

  plan = await Plan.create({
    key: 'flows-test-plan',
    name: 'Flows Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });

  org = await Organization.create({ name: 'Flows Org', planId: plan.id, subscriptionStatus: 'active' });
  otherOrg = await Organization.create({ name: 'Other Flows Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@flows.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@flows.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@otherflows.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const provider = await Provider.create({ organizationId: org.id, name: 'WA Line', type: 'whatsapp' });
  credential = await Credential.create({
    organizationId: org.id,
    providerId: provider.id,
    name: 'WA Line',
    config: { phoneNumberId: '123' },
    secrets: new Map([['accessToken', encryptSecret('t')]])
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@flows.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@flows.local', 'ViewerPass123');
  otherOrgCookie = await loginAs('admin@otherflows.local', 'OtherPass123');
});

test.beforeEach(async () => {
  received.length = 0;
  await Promise.all([Flow.deleteMany({}), FlowRun.deleteMany({}), Message.deleteMany({}), Conversation.deleteMany({})]);
  await Plan.updateOne({ _id: plan.id }, { $set: { maxMessagesPerMonth: 1000 } });
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => receiver.close(resolve));
});

/* ------------------------------------------------------------- matching */

test('keyword triggers match the way people expect', () => {
  const context = (text) => ({ message: { text } });

  const contains = { trigger: { type: 'message.inbound', config: { match: 'contains', keywords: ['price', 'cost'] } } };
  assert.equal(triggerMatches(contains, context('what is the PRICE?')), true, 'case-insensitive');
  assert.equal(triggerMatches(contains, context('how much does it cost')), true, 'any keyword is enough');
  assert.equal(triggerMatches(contains, context('do you deliver?')), false);

  const exact = { trigger: { type: 'message.inbound', config: { match: 'equals', keywords: ['stop'] } } };
  assert.equal(triggerMatches(exact, context(' STOP ')), true, 'trimmed and lowercased');
  assert.equal(triggerMatches(exact, context('stop sending me these')), false, 'exact means exact');

  const starts = { trigger: { type: 'message.inbound', config: { match: 'starts_with', keywords: ['help'] } } };
  assert.equal(triggerMatches(starts, context('help me please')), true);
  assert.equal(triggerMatches(starts, context('please help me')), false);

  const any = { trigger: { type: 'message.inbound', config: { match: 'any' } } };
  assert.equal(triggerMatches(any, context('anything at all')), true);
});

test('a keyword trigger with no keywords matches nothing, rather than everything', () => {
  // The dangerous default: an unfinished flow that auto-replies to every
  // message in the inbox.
  const flow = { trigger: { type: 'message.inbound', config: { match: 'contains', keywords: [] } } };
  assert.equal(triggerMatches(flow, { message: { text: 'hello' } }), false);
});

test('conditions cover the operators the editor offers', () => {
  const context = { message: { text: 'Hello World' }, providerType: 'whatsapp', contact: '' };

  assert.equal(evaluateCondition({ field: 'message.text', operator: 'contains', value: 'world' }, context), true);
  assert.equal(evaluateCondition({ field: 'message.text', operator: 'not_contains', value: 'goodbye' }, context), true);
  assert.equal(evaluateCondition({ field: 'providerType', operator: 'equals', value: 'whatsapp' }, context), true);
  assert.equal(evaluateCondition({ field: 'providerType', operator: 'not_equals', value: 'sms' }, context), true);
  assert.equal(evaluateCondition({ field: 'message.text', operator: 'starts_with', value: 'hello' }, context), true);
  assert.equal(evaluateCondition({ field: 'contact', operator: 'is_empty' }, context), true);
  assert.equal(evaluateCondition({ field: 'message.text', operator: 'is_not_empty' }, context), true);

  // A field that doesn't exist reads as empty rather than throwing.
  assert.equal(evaluateCondition({ field: 'nope.nothing', operator: 'is_empty' }, context), true);
  // An operator we don't know must never pass — that would run unauthorised actions.
  assert.equal(evaluateCondition({ field: 'message.text', operator: 'sorcery', value: 'x' }, context), false);
});

test('the context exposes the message text whichever shape it arrived in', () => {
  const inbound = buildContext({
    message: { providerType: 'whatsapp', direction: 'inbound', fromAddress: '91555', type: 'text', status: 'delivered', payload: { text: { body: 'from meta' } } },
    conversation: null
  });
  assert.equal(inbound.message.text, 'from meta');
  assert.equal(inbound.contact, '91555');

  const outbound = buildContext({
    message: { providerType: 'sms', direction: 'outbound', toAddress: '15550', type: 'text', status: 'sent', payload: { text: 'we sent this' } },
    conversation: null
  });
  assert.equal(outbound.message.text, 'we sent this');
  assert.equal(outbound.contact, '15550');
});

/* ------------------------------------------------------------ execution */

test('a matching message runs the flow and calls the URL', async () => {
  await makeFlow({ trigger: { type: 'message.inbound', config: { match: 'contains', keywords: ['price'] } } });

  await customerSays('what is the price?');

  assert.equal(received.length, 1);
  const payload = JSON.parse(received[0]);
  assert.equal(payload.message.text, 'what is the price?');
  assert.equal(payload.contact, '919876543210');

  const [run] = await FlowRun.find({});
  assert.equal(run.status, 'completed');
  assert.equal(run.steps[0].status, 'ok');
});

test('a non-matching message leaves no run behind', async () => {
  await makeFlow({ trigger: { type: 'message.inbound', config: { match: 'contains', keywords: ['price'] } } });

  await customerSays('do you deliver to Pune?');

  assert.equal(received.length, 0);
  // Recording a skip for every unrelated message would bury the useful ones.
  assert.equal(await FlowRun.countDocuments({}), 0);
});

test('a disabled flow does nothing', async () => {
  await makeFlow({ enabled: false });
  await customerSays('hello');

  assert.equal(received.length, 0);
  assert.equal(await FlowRun.countDocuments({}), 0);
});

test('conditions that fail are recorded with a reason', async () => {
  await makeFlow({
    conditions: [{ field: 'message.text', operator: 'contains', value: 'urgent' }]
  });

  await customerSays('just browsing');

  assert.equal(received.length, 0);
  const [run] = await FlowRun.find({});
  assert.equal(run.status, 'skipped');
  assert.match(run.skipReason, /conditions did not match/);
});

test('conditionMatch any passes when one of several matches', async () => {
  await makeFlow({
    conditionMatch: 'any',
    conditions: [
      { field: 'message.text', operator: 'contains', value: 'refund' },
      { field: 'message.text', operator: 'contains', value: 'cancel' }
    ]
  });

  await customerSays('I want to cancel my order');
  assert.equal(received.length, 1);
});

test('a flow narrowed to another channel stays out of it', async () => {
  await makeFlow({ providerType: 'sms' });
  await customerSays('hello');

  assert.equal(received.length, 0);
  assert.equal(await FlowRun.countDocuments({}), 0);
});

test('a failing action is recorded as failed, not silently swallowed', async () => {
  await makeFlow({ actions: [{ type: 'http.request', config: { url: 'http://127.0.0.1:1/nothing', method: 'POST' } }] });

  await customerSays('hello');

  const [run] = await FlowRun.find({});
  assert.equal(run.status, 'failed');
  assert.equal(run.steps[0].status, 'failed');
  assert.ok(run.steps[0].detail.length > 0, 'the reason has to be readable later');
});

test('one flow failing does not stop another from running', async () => {
  await makeFlow({ name: 'broken', actions: [{ type: 'http.request', config: { url: 'http://127.0.0.1:1/x' } }] });
  await makeFlow({ name: 'working' });

  await customerSays('hello');

  assert.equal(received.length, 1, 'the healthy flow still ran');
  assert.equal(await FlowRun.countDocuments({}), 2);
});

test('message text is substituted into an action', async () => {
  await makeFlow({
    actions: [{ type: 'http.request', config: { url: `${receiverUrl}?from={{contact}}`, method: 'POST' } }]
  });

  await customerSays('hi there');
  assert.equal(received.length, 1, 'the rendered URL still resolved');
});

/* ----------------------------------------------------------- the guards */

test('a message a flow sent never triggers flows', async () => {
  // Otherwise an auto-reply produces a status event, which runs a flow, which
  // sends again — the cycle this guard exists to prevent.
  await makeFlow({ trigger: { type: 'message.status', config: { statuses: ['sent', 'delivered'] } } });

  const sentByFlow = await Message.create({
    organizationId: org.id,
    providerId: credential.providerId,
    credentialId: credential.id,
    providerType: 'whatsapp',
    direction: 'outbound',
    toAddress: '919876543210',
    type: 'text',
    payload: { text: 'auto-reply' },
    status: 'delivered',
    sentByFlowId: new mongoose.Types.ObjectId()
  });

  await dispatchToFlows({ organizationId: org.id, triggerType: 'message.status', message: sentByFlow });

  assert.equal(received.length, 0);
  assert.equal(await FlowRun.countDocuments({}), 0);
});

test('a send action refuses to run when the WhatsApp window is closed', async () => {
  await makeFlow({
    trigger: { type: 'message.status', config: { statuses: ['delivered'] } },
    actions: [{ type: 'send.text', config: { text: 'Anyone there?' } }]
  });

  // A thread whose last inbound was two days ago.
  const stale = await Message.create({
    organizationId: org.id,
    providerId: credential.providerId,
    credentialId: credential.id,
    providerType: 'whatsapp',
    direction: 'inbound',
    fromAddress: '919876543210',
    type: 'text',
    payload: { text: { body: 'old' } },
    status: 'delivered',
    createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000)
  });
  await recordInbound(stale);

  const outboundMessage = await Message.create({
    organizationId: org.id,
    providerId: credential.providerId,
    credentialId: credential.id,
    providerType: 'whatsapp',
    direction: 'outbound',
    toAddress: '919876543210',
    type: 'text',
    payload: { text: 'x' },
    status: 'delivered'
  });

  await dispatchToFlows({ organizationId: org.id, triggerType: 'message.status', message: outboundMessage });

  const [run] = await FlowRun.find({});
  assert.equal(run.steps[0].status, 'skipped');
  assert.match(run.steps[0].detail, /24-hour/);
  assert.equal(await Message.countDocuments({ sentByFlowId: { $ne: null } }), 0, 'nothing should have been sent');
});

test('a flow cannot send past the plan quota', async () => {
  // An automation that sent without counting would be a hole in the plan limits.
  await Plan.updateOne({ _id: plan.id }, { $set: { maxMessagesPerMonth: 0 } });

  await makeFlow({ actions: [{ type: 'send.text', config: { text: 'Thanks for your message!' } }] });
  await customerSays('hello');

  const [run] = await FlowRun.find({});
  assert.equal(run.status, 'failed');
  assert.match(run.steps[0].detail, /messages per month/);
  assert.equal(await Message.countDocuments({ sentByFlowId: { $ne: null } }), 0);
});

/* -------------------------------------------------------------- the API */

test('an admin can create, toggle and delete a flow', async () => {
  const created = await (
    await api('/', {
      method: 'POST',
      body: {
        name: 'Price enquiries',
        trigger: { type: 'message.inbound', config: { match: 'contains', keywords: ['price'] } },
        actions: [{ type: 'http.request', config: { url: receiverUrl } }]
      }
    })
  ).json();

  assert.equal(created.enabled, false, 'a new flow is off until you turn it on');

  const toggled = await (await api(`/${created._id}`, { method: 'PATCH', body: { enabled: true } })).json();
  assert.equal(toggled.enabled, true);

  assert.equal((await api(`/${created._id}`, { method: 'DELETE' })).status, 200);
  assert.equal(await Flow.countDocuments({}), 0);
});

test('an action missing a required field is rejected at save time', async () => {
  const response = await api('/', {
    method: 'POST',
    body: {
      name: 'Broken',
      trigger: { type: 'message.inbound', config: {} },
      actions: [{ type: 'send.text', config: {} }]
    }
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /needs/);
});

test('unknown triggers and actions are rejected', async () => {
  const badTrigger = await api('/', { method: 'POST', body: { name: 'x', trigger: { type: 'moon.phase' } } });
  assert.equal(badTrigger.status, 400);

  const badAction = await api('/', {
    method: 'POST',
    body: { name: 'x', trigger: { type: 'message.inbound' }, actions: [{ type: 'launch.missiles' }] }
  });
  assert.equal(badAction.status, 400);
});

test('simulate explains exactly which gate stopped a flow', async () => {
  const flow = await makeFlow({
    trigger: { type: 'message.inbound', config: { match: 'contains', keywords: ['price'] } },
    conditions: [{ field: 'message.text', operator: 'contains', value: 'urgent' }]
  });

  const noMatch = await (await api(`/${flow.id}/simulate`, { method: 'POST', body: { text: 'do you deliver?' } })).json();
  assert.equal(noMatch.outcome, 'skipped');
  assert.match(noMatch.reason, /trigger did not match/);

  const conditionFails = await (await api(`/${flow.id}/simulate`, { method: 'POST', body: { text: 'what is the price?' } })).json();
  assert.equal(conditionFails.outcome, 'skipped');
  assert.match(conditionFails.reason, /conditions did not match/);

  const passes = await (await api(`/${flow.id}/simulate`, { method: 'POST', body: { text: 'urgent — what is the price?' } })).json();
  assert.equal(passes.outcome, 'completed');
  assert.equal(passes.steps[0].status, 'skipped', 'a test run must not actually call anything');
  assert.equal(received.length, 0, 'and definitely must not reach a real endpoint');
});

test('viewers can read flows but not change or simulate them', async () => {
  const flow = await makeFlow();

  assert.equal((await api('/', { cookie: viewerCookie })).status, 200);
  assert.equal((await api('/', { method: 'POST', cookie: viewerCookie, body: { name: 'x', trigger: { type: 'message.inbound' } } })).status, 403);
  assert.equal((await api(`/${flow.id}`, { method: 'PATCH', cookie: viewerCookie, body: { enabled: false } })).status, 403);
  assert.equal((await api(`/${flow.id}/simulate`, { method: 'POST', cookie: viewerCookie, body: { text: 'x' } })).status, 403);
});

test('flows and their runs are scoped to one organization', async () => {
  const flow = await makeFlow();
  await customerSays('hello');

  assert.equal((await (await api('/', { cookie: otherOrgCookie })).json()).length, 0);
  assert.equal((await api(`/${flow.id}`, { cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/${flow.id}`, { method: 'PATCH', cookie: otherOrgCookie, body: { enabled: false } })).status, 404);

  const theirRuns = await (await api('/runs', { cookie: otherOrgCookie })).json();
  assert.equal(theirRuns.total, 0);
});

test('another organization\'s message never runs our flows', async () => {
  await makeFlow();

  const theirMessage = await Message.create({
    organizationId: otherOrg.id,
    credentialId: credential.id,
    providerType: 'whatsapp',
    direction: 'inbound',
    fromAddress: '919876543210',
    type: 'text',
    payload: { text: { body: 'hello' } },
    status: 'delivered'
  });

  await dispatchToFlows({ organizationId: otherOrg.id, triggerType: 'message.inbound', message: theirMessage });

  assert.equal(received.length, 0);
  assert.equal(await FlowRun.countDocuments({}), 0);
});
