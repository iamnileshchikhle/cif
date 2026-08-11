import test from 'node:test';
import assert from 'node:assert/strict';
import { Framework, WhatsAppProvider } from '../src/index.js';

function stubFetch(id = 'wamid.stub1') {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => ({ messages: [{ id }] })
  });
}

function makeWhatsApp(overrides = {}) {
  return new WhatsAppProvider({
    accessToken: 'token',
    phoneNumberId: '123',
    fetch: stubFetch(),
    ...overrides
  });
}

test('framework registers and sends a WhatsApp message', async () => {
  const app = new Framework();
  app.use(makeWhatsApp());

  const result = await app.send({
    provider: 'whatsapp',
    to: '919876543210',
    type: 'text',
    text: 'Hello World!'
  });

  assert.equal(result.provider, 'whatsapp');
  assert.equal(result.status, 'sent');
  assert.equal(result.to, '919876543210');
});

test('framework rejects missing provider configuration', async () => {
  const app = new Framework();

  await assert.rejects(
    () => app.send({ to: '919876543210', type: 'text', text: 'Hello' }),
    /No provider configured/i
  );
});

test('framework exposes registered providers', () => {
  const app = new Framework();
  const provider = makeWhatsApp();

  app.use(provider);

  assert.deepEqual(app.getProviderNames(), ['whatsapp']);
  assert.equal(app.hasProvider('whatsapp'), true);
});

test('framework sends a text message with the convenience API', async () => {
  const app = new Framework();
  app.use(makeWhatsApp());

  const result = await app.sendText({
    to: '919876543210',
    text: 'Hello from CIF'
  });

  assert.equal(result.provider, 'whatsapp');
  assert.equal(result.type, 'text');
  assert.equal(result.status, 'sent');
});

test('framework sends template, media, and document messages via convenience APIs', async () => {
  const app = new Framework();
  app.use(makeWhatsApp());

  const template = await app.sendTemplate({ to: '919876543210', name: 'welcome', language: 'en_US' });
  assert.equal(template.type, 'template');

  const image = await app.sendImage({ to: '919876543210', link: 'https://example.com/a.png' });
  assert.equal(image.type, 'image');

  const document = await app.sendDocument({ to: '919876543210', mediaId: 'media123', filename: 'invoice.pdf' });
  assert.equal(document.type, 'document');
});

test('framework exposes config seeded from constructor options', () => {
  const app = new Framework({ retries: 3 });

  assert.equal(app.config.get('retries'), 3);
  assert.equal(app.config.get('missing', 'fallback'), 'fallback');
});

test('framework emits lifecycle events around registration and send', async () => {
  const app = new Framework();
  const seen = [];

  app.events.on('provider:registered', ({ name }) => seen.push(`provider:${name}`));
  app.events.on('message:before-send', () => seen.push('before-send'));
  app.events.on('message:sent', ({ result }) => seen.push(`sent:${result.status}`));

  app.use(makeWhatsApp());

  await app.sendText({ to: '919876543210', text: 'Hello from CIF' });

  assert.deepEqual(seen, ['provider:whatsapp', 'before-send', 'sent:sent']);
});

test('framework emits message:error when a provider throws', async () => {
  const app = new Framework();
  const errors = [];

  app.events.on('message:error', ({ error }) => errors.push(error.message));
  app.use(new WhatsAppProvider());

  await assert.rejects(
    () => app.sendText({ to: '919876543210', text: 'Hello' }),
    /not configured/i
  );

  assert.equal(errors.length, 1);
  assert.match(errors[0], /not configured/i);
});
