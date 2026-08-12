import test from 'node:test';
import assert from 'node:assert/strict';
import { WhatsAppProvider } from '../../src/providers/whatsapp.js';
import { WhatsAppTemplateManager } from '../../src/providers/whatsapp-templates.js';

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

function createFetchMock(responses) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return responses.shift();
  };
  fetch.calls = calls;
  return fetch;
}

function makeManager(fetch) {
  const provider = new WhatsAppProvider({ accessToken: 'test-token', phoneNumberId: '1234567890', fetch });
  return { manager: new WhatsAppTemplateManager(provider), fetch };
}

test('throws without a provider instance', () => {
  assert.throws(() => new WhatsAppTemplateManager(), /requires a WhatsAppProvider instance/);
});

test('submit() posts to the WABA message_templates endpoint and normalizes the response', async () => {
  const { manager, fetch } = makeManager(createFetchMock([jsonResponse({ id: 'meta-tpl-1', status: 'PENDING', category: 'UTILITY' })]));

  const result = await manager.submit({
    wabaId: 'waba-123',
    name: 'order_confirmation',
    language: 'en_US',
    category: 'utility',
    body: 'Hi {{1}}, your order {{2}} shipped.',
    exampleValues: ['Asha', '48213']
  });

  assert.equal(fetch.calls[0].url, 'https://graph.facebook.com/v20.0/waba-123/message_templates');
  const payload = JSON.parse(fetch.calls[0].init.body);
  assert.equal(payload.category, 'UTILITY');
  assert.deepEqual(payload.components, [
    {
      type: 'BODY',
      text: 'Hi {{1}}, your order {{2}} shipped.',
      example: { body_text: [['Asha', '48213']] }
    }
  ]);

  assert.deepEqual(result, { metaTemplateId: 'meta-tpl-1', status: 'pending', category: 'utility' });
});

test('submit() omits the example block when the body has no variables', async () => {
  const { manager, fetch } = makeManager(createFetchMock([jsonResponse({ id: 'meta-tpl-2', status: 'PENDING', category: 'UTILITY' })]));

  await manager.submit({ wabaId: 'waba-123', name: 'plain_notice', language: 'en_US', category: 'utility', body: 'Your account is active.' });

  const payload = JSON.parse(fetch.calls[0].init.body);
  assert.deepEqual(payload.components, [{ type: 'BODY', text: 'Your account is active.' }]);
});

test('submit() rejects a variable body with no example values, before making a network call', async () => {
  const { manager, fetch } = makeManager(createFetchMock([]));

  await assert.rejects(
    () =>
      manager.submit({
        wabaId: 'waba-123',
        name: 'order_confirmation',
        language: 'en_US',
        category: 'utility',
        body: 'Hi {{1}}, your order {{2}} shipped.'
      }),
    /example value for each one/
  );
  assert.equal(fetch.calls.length, 0);
});

test('submit() validates before making a network call', async () => {
  const { manager, fetch } = makeManager(createFetchMock([]));

  await assert.rejects(
    () => manager.submit({ wabaId: 'waba-123', name: 'Bad Name', language: 'en_US', category: 'utility', body: 'hi' }),
    /Template is not valid for submission/
  );
  assert.equal(fetch.calls.length, 0);
});

test('submit() requires a wabaId', async () => {
  const { manager } = makeManager(createFetchMock([]));

  await assert.rejects(
    () => manager.submit({ name: 'order_confirmation', language: 'en_US', category: 'utility', body: 'hi' }),
    /wabaId is required/
  );
});

test('submit() surfaces a normalized error on API failure', async () => {
  const { manager } = makeManager(createFetchMock([jsonResponse({ error: { message: 'Invalid parameter' } }, { ok: false, status: 400 })]));

  await assert.rejects(
    () =>
      manager.submit({
        wabaId: 'waba-123',
        name: 'order_confirmation',
        language: 'en_US',
        category: 'utility',
        body: 'Hi {{1}}, your order shipped.',
        exampleValues: ['Asha']
      }),
    /Invalid parameter/
  );
});

test('getStatus() resolves the current review status', async () => {
  const { manager, fetch } = makeManager(
    createFetchMock([jsonResponse({ status: 'APPROVED', category: 'UTILITY', rejected_reason: null })])
  );

  const result = await manager.getStatus({ templateId: 'meta-tpl-1' });

  assert.equal(fetch.calls[0].url, 'https://graph.facebook.com/v20.0/meta-tpl-1?fields=status,category,rejected_reason');
  assert.deepEqual(result, { status: 'approved', category: 'utility', rejectedReason: null });
});

test('getStatus() requires a templateId', async () => {
  const { manager } = makeManager(createFetchMock([]));
  await assert.rejects(() => manager.getStatus({}), /templateId is required/);
});
