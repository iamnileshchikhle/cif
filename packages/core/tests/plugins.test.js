import test from 'node:test';
import assert from 'node:assert/strict';
import { Framework, WhatsAppProvider } from '../src/index.js';

test('framework runs before/after plugins around a provider send', async () => {
  const app = new Framework();
  const events = [];

  app.usePlugin({
    name: 'logger',
    async beforeSend(context) {
      events.push(`before:${context.message.provider}`);
      return true;
    },
    async afterSend(context, result) {
      events.push(`after:${result.provider}`);
      result.logged = true;
    }
  });

  app.use(new WhatsAppProvider({
    accessToken: 'token',
    phoneNumberId: '123',
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.stub1' }] }) })
  }));

  const result = await app.send({
    provider: 'whatsapp',
    to: '919876543210',
    type: 'text',
    text: 'Hello from CIF'
  });

  assert.deepEqual(events, ['before:whatsapp', 'after:whatsapp']);
  assert.equal(result.logged, true);
});
