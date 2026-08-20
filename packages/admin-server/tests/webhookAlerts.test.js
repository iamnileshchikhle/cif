import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { Setting } from '../src/models/Setting.js';
import { Provider } from '../src/models/Provider.js';
import { Credential } from '../src/models/Credential.js';
import { WebhookEvent } from '../src/models/WebhookEvent.js';
import { WebhookEndpoint } from '../src/models/WebhookEndpoint.js';
import { WebhookDelivery } from '../src/models/WebhookDelivery.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { queueEvent, deliverOne } from '../src/lib/outboundWebhooks.js';
import { notifyWebhookError, resetAlertThrottle } from '../src/lib/notifications.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-alerts-test';

const CRLF = '\r\n';

let org;
let smtp;
let smtpPort;
let server;
let baseUrl;
let waCredential;
const inboxes = [];

// A throwaway SMTP server. The alert path ends in a real Nodemailer send, so
// stubbing the mailer would test everything except whether mail actually leaves.
function startSmtpStub() {
  return net.createServer((socket) => {
    let buffer = '';
    let capturing = false;
    let body = '';

    socket.write(`220 test ESMTP${CRLF}`);

    socket.on('data', (chunk) => {
      buffer += chunk.toString();

      let index;
      while ((index = buffer.indexOf(CRLF)) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);

        if (capturing) {
          if (line === '.') {
            capturing = false;
            inboxes.push(body);
            body = '';
            socket.write(`250 OK${CRLF}`);
          } else {
            body += `${line}\n`;
          }
          continue;
        }

        const command = line.toUpperCase();
        if (command.startsWith('EHLO') || command.startsWith('HELO')) {
          socket.write(`250-test${CRLF}250 AUTH PLAIN LOGIN${CRLF}`);
        } else if (command.startsWith('AUTH')) {
          socket.write(`235 OK${CRLF}`);
        } else if (command === 'DATA') {
          capturing = true;
          socket.write(`354 Send data${CRLF}`);
        } else if (command === 'QUIT') {
          socket.write(`221 Bye${CRLF}`);
          socket.end();
        } else {
          socket.write(`250 OK${CRLF}`);
        }
      }
    });

    socket.on('error', () => {});
  });
}

// Alerts are fire-and-forget, so tests wait for the mail rather than assuming
// it has already landed.
async function waitForEmail({ attempts = 60, delayMs = 50 } = {}) {
  const before = inboxes.length;
  for (let i = 0; i < attempts; i += 1) {
    if (inboxes.length > before) return inboxes[inboxes.length - 1];
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return null;
}

test.before(async () => {
  await connectDb(mongoUri);

  smtp = startSmtpStub();
  smtp.listen(0);
  await new Promise((resolve) => smtp.once('listening', resolve));
  smtpPort = smtp.address().port;

  const plan = await Plan.create({
    key: 'alerts-test-plan',
    name: 'Alerts Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });
  org = await Organization.create({ name: 'Alerts Org', planId: plan.id, subscriptionStatus: 'active' });

  // The org's own email credential — alerts go out over this, not a platform account.
  const emailProvider = await Provider.create({ organizationId: org.id, name: 'Alert Mailer', type: 'email' });
  await Credential.create({
    organizationId: org.id,
    providerId: emailProvider.id,
    name: 'Alert Mailer',
    config: { smtpHost: '127.0.0.1', smtpPort: String(smtpPort), smtpUser: 'u', fromAddress: 'cif@test.local' },
    secrets: new Map([['smtpPassword', encryptSecret('p')]])
  });

  // A WhatsApp credential to aim the public receiver at.
  const waProvider = await Provider.create({ organizationId: org.id, name: 'WA Line', type: 'whatsapp' });
  waCredential = await Credential.create({
    organizationId: org.id,
    providerId: waProvider.id,
    name: 'WA Line',
    config: { phoneNumberId: '123' },
    secrets: new Map([['accessToken', encryptSecret('t')]])
  });

  const app = createApp({ sessionSecret: 'test-secret', clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.beforeEach(async () => {
  inboxes.length = 0;
  resetAlertThrottle();
  await WebhookEndpoint.deleteMany({});
  await WebhookDelivery.deleteMany({});
  await Setting.deleteMany({});
  await Setting.create({
    organizationId: org.id,
    group: 'notifications',
    value: { alertEmail: 'ops@test.local', notifyOnFailure: true, notifyOnWebhookError: true }
  });
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => smtp.close(resolve));
  await new Promise((resolve) => server.close(resolve));
});

function makeEndpoint(overrides = {}) {
  return WebhookEndpoint.create({
    organizationId: org.id,
    label: 'Partner CRM',
    // Nothing listens here, so every delivery fails the way a dead partner would.
    url: 'http://127.0.0.1:1/hooks',
    secretEncrypted: encryptSecret('whsec_test'),
    ...overrides
  });
}

test('nothing is sent while the toggle is off', async () => {
  await Setting.updateOne({ organizationId: org.id, group: 'notifications' }, { $set: { 'value.notifyOnWebhookError': false } });

  notifyWebhookError({ organizationId: org.id, throttleKey: 'x', subject: '[CIF] nope', lines: ['nope'] });

  assert.equal(await waitForEmail({ attempts: 8 }), null, 'the toggle must actually gate the alert');
});

test('nothing is sent when no alert address is configured', async () => {
  await Setting.updateOne({ organizationId: org.id, group: 'notifications' }, { $set: { 'value.alertEmail': '' } });

  notifyWebhookError({ organizationId: org.id, throttleKey: 'x', subject: '[CIF] nope', lines: ['nope'] });

  assert.equal(await waitForEmail({ attempts: 8 }), null);
});

test('a delivery that runs out of attempts alerts, naming the endpoint', async () => {
  const endpoint = await makeEndpoint();
  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_1' } });
  // Start on the final attempt rather than waiting out the real backoff.
  await WebhookDelivery.updateOne({ _id: queued._id }, { attempt: 5, maxAttempts: 6 });

  const delivery = await deliverOne(queued._id);
  assert.equal(delivery.status, 'failed');

  const email = await waitForEmail();
  assert.ok(email, 'a permanently failed delivery must raise an alert');
  assert.match(email, /failed permanently/);
  assert.ok(email.includes(endpoint.label));
});

test('one outage sends one email, not one per lost event', async () => {
  await makeEndpoint();

  for (let i = 0; i < 3; i += 1) {
    const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: `msg_${i}` } });
    await WebhookDelivery.updateOne({ _id: queued._id }, { attempt: 5, maxAttempts: 6 });
    await deliverOne(queued._id);
  }

  await waitForEmail();
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(inboxes.length, 1, `expected repeats to be grouped, got ${inboxes.length} emails`);
});

test('an endpoint being disabled alerts even inside the cooldown', async () => {
  // One failure short of the threshold, and already inside this endpoint's cooldown.
  const endpoint = await makeEndpoint({ consecutiveFailures: 14 });
  notifyWebhookError({
    organizationId: org.id,
    throttleKey: `delivery-failed:${endpoint.id}`,
    subject: '[CIF] an earlier alert',
    lines: ['earlier']
  });
  await waitForEmail();
  inboxes.length = 0;

  const [queued] = await queueEvent({ organizationId: org.id, eventType: 'message.inbound', data: { id: 'msg_x' } });
  await deliverOne(queued._id);

  assert.equal((await WebhookEndpoint.findById(endpoint.id)).enabled, false, 'the endpoint should have been parked');

  const email = await waitForEmail();
  assert.ok(email, 'being disabled is terminal — it must alert regardless of cooldown');
  assert.match(email, /has been disabled/);
});

test('alerts never cross into another organization', async () => {
  // No notification settings and no email credential of its own.
  const otherOrg = await Organization.create({ name: 'Someone Else', planId: (await Plan.findOne()).id });

  notifyWebhookError({ organizationId: otherOrg.id, throttleKey: 'x', subject: '[CIF] nope', lines: ['nope'] });

  assert.equal(await waitForEmail({ attempts: 8 }), null);
});

test('an unreadable incoming webhook alerts, and records why on the event', async () => {
  await WebhookEvent.deleteMany({});

  // A shape the WhatsApp parser chokes on: statuses as an object, not an array.
  const response = await fetch(`${baseUrl}/webhooks/${waCredential.id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entry: [{ changes: [{ value: { statuses: { id: 'wamid.X' } } }] }] })
  });

  // Still 200: the provider retrying can't fix a payload we can't read, and the
  // raw event is already stored for inspection.
  assert.equal(response.status, 200);
  assert.equal((await response.json()).parsed, false);

  const email = await waitForEmail();
  assert.ok(email, 'an unreadable incoming webhook must raise an alert');
  assert.match(email, /Could not process an incoming whatsapp webhook/);

  const [event] = await WebhookEvent.find({ organizationId: org.id }).sort({ createdAt: -1 }).limit(1);
  assert.ok(event.processingError, 'the reason should be stored next to the payload');
  assert.deepEqual(event.rawPayload.entry[0].changes[0].value.statuses, { id: 'wamid.X' }, 'the raw payload is kept verbatim');
});

test('a readable incoming webhook raises no alert', async () => {
  const response = await fetch(`${baseUrl}/webhooks/${waCredential.id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entry: [{ changes: [{ value: { messages: [{ from: '919876543210', id: 'wamid.OK', type: 'text', text: { body: 'hi' } }] } }] }]
    })
  });

  assert.equal((await response.json()).parsed, true);
  assert.equal(await waitForEmail({ attempts: 8 }), null, 'a normal reply is not an error');
});
