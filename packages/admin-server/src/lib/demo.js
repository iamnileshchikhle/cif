import crypto from 'node:crypto';
import { getConnector, MESSAGE_CAPABILITIES } from 'cif';
import { Connection } from '../models/Connection.js';
import { Provider } from '../models/Provider.js';
import { Credential } from '../models/Credential.js';
import { Message } from '../models/Message.js';
import { encryptSecret } from './crypto.js';
import { recordInbound } from './conversations.js';
import { handleFlowEvent } from './flowEngine.js';
import { dispatchEvent, serializeMessage } from './outboundWebhooks.js';

// Demo mode exists because the real integrations are blocked behind app
// reviews that take weeks, and the product still has to be shown to people.
//
// It is deliberately not a mock layer bolted onto the UI: a simulated message
// is written to the same collections, opens the same conversation, and runs
// the same flows and outbound webhooks as a real one. The only difference is
// that nothing leaves the machine. That makes the demo honest — what you see
// is the system working — and it makes it useful as a test bed.

const DEMO_TOKEN = 'demo-connection-no-token-needed';

// Names and openers per channel, so a demo looks like a business rather than
// like "test 1", "test 2".
const CAST = [
  { name: 'Priya Sharma', opener: 'Hi! Is the blue one still in stock?' },
  { name: 'Arjun Mehta', opener: 'What is the price for 50 units?' },
  { name: 'Sara Khan', opener: 'My order hasn’t arrived yet — can you check?' },
  { name: 'Rahul Verma', opener: 'Do you deliver to Pune?' },
  { name: 'Ananya Iyer', opener: 'Can I get a refund on this?' }
];

const ADDRESS_SHAPES = {
  whatsapp: () => `9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
  sms: () => `+1555${Math.floor(1000 + Math.random() * 8999)}`,
  telegram: () => String(Math.floor(100_000_000 + Math.random() * 899_999_999)),
  email: (person) => `${person.name.split(' ')[0].toLowerCase()}@example.com`,
  instagram: (person) => person.name.split(' ')[0].toLowerCase() + Math.floor(Math.random() * 99),
  messenger: () => String(Math.floor(1_000_000_000_000_000 + Math.random() * 8_999_999_999_999_999)),
  tiktok: (person) => `@${person.name.split(' ')[0].toLowerCase()}`,
  twitter: (person) => `@${person.name.split(' ')[0].toLowerCase()}`,
  youtube: () => `UC${crypto.randomBytes(11).toString('base64url').slice(0, 22)}`,
  linkedin: () => `urn:li:person:${crypto.randomBytes(6).toString('base64url')}`
};

function addressFor(providerType, person) {
  return (ADDRESS_SHAPES[providerType] ?? ADDRESS_SHAPES.instagram)(person);
}

/**
 * Stands up a demo connection and everything downstream of it, so the channel
 * appears throughout the console exactly as a connected one would.
 */
export async function createDemoConnection({ organizationId, connectorKey, userId }) {
  const connector = getConnector(connectorKey);
  const providerType = connector.messageProviderType;

  if (!providerType) {
    throw new Error(`${connector.label} has no message channel to demonstrate.`);
  }

  const accountName = `${connector.label} Demo`;

  const connection = await Connection.findOneAndUpdate(
    { organizationId, connector: connectorKey, externalAccountId: `demo-${connectorKey}` },
    {
      organizationId,
      connector: connectorKey,
      externalAccountId: `demo-${connectorKey}`,
      externalAccountName: accountName,
      accessTokenEncrypted: encryptSecret(DEMO_TOKEN),
      scopes: [],
      status: 'active',
      statusDetail: 'Demo connection — nothing is sent to the real platform.',
      lastCheckedAt: new Date(),
      connectedByUserId: userId,
      isDemo: true
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const provider = await Provider.findOneAndUpdate(
    { organizationId, type: providerType, name: accountName },
    { organizationId, type: providerType, name: accountName },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  // `demo: true` on the credential is what makes the send path use
  // DemoProvider — a demo credential can never reach a real platform even if
  // someone points a live flow at it.
  const credential = await Credential.findOneAndUpdate(
    { organizationId, providerId: provider._id },
    {
      organizationId,
      providerId: provider._id,
      config: { demo: true, connectionId: connection.id, providerType },
      secrets: {},
      secretPreviews: {},
      lastTestStatus: 'verified',
      lastTestedAt: new Date(),
      lastTestDetail: { demo: true }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return { connection, provider, credential };
}

/**
 * Injects an inbound message on a demo channel, down the same road a real
 * webhook takes: stored, filed into a conversation, then handed to flows and
 * outbound webhooks.
 */
export async function simulateInbound({ organizationId, credential, providerType, from, text }) {
  const person = CAST[Math.floor(Math.random() * CAST.length)];
  const contact = from || addressFor(providerType, person);
  const body = text || person.opener;

  const message = await Message.create({
    organizationId,
    providerId: credential.providerId,
    credentialId: credential._id ?? credential.id,
    providerType,
    direction: 'inbound',
    fromAddress: contact,
    type: 'text',
    payload: { text: { body }, demo: true },
    status: 'delivered',
    events: [{ status: 'delivered', detail: { source: 'demo' } }]
  });

  const conversation = await recordInbound(message);
  if (conversation && !conversation.contactName) {
    conversation.contactName = person.name;
    await conversation.save();
  }

  dispatchEvent({ organizationId, eventType: 'message.inbound', data: serializeMessage(message) });
  handleFlowEvent({ organizationId, triggerType: 'message.inbound', message, conversation });

  return { message, conversation };
}

export function isDemoCredential(credential) {
  const config = credential?.config instanceof Map ? Object.fromEntries(credential.config) : credential?.config ?? {};
  return Boolean(config.demo);
}

export function demoChannels() {
  return Object.keys(MESSAGE_CAPABILITIES);
}
