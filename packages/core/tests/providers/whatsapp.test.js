import test from 'node:test';
import assert from 'node:assert/strict';
import { WhatsAppProvider } from '../../src/providers/whatsapp.js';

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body, arrayBuffer: async () => body };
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

function makeProvider(fetch, overrides = {}) {
  return new WhatsAppProvider({
    accessToken: 'test-token',
    phoneNumberId: '1234567890',
    fetch,
    ...overrides
  });
}

test('send() posts a text message and normalizes the response', async () => {
  const fetch = createFetchMock([
    jsonResponse({ messages: [{ id: 'wamid.text123' }] })
  ]);
  const provider = makeProvider(fetch);

  const result = await provider.send({ to: '919876543210', type: 'text', text: 'Hello' });

  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, 'https://graph.facebook.com/v20.0/1234567890/messages');
  assert.equal(fetch.calls[0].init.headers.Authorization, 'Bearer test-token');

  const payload = JSON.parse(fetch.calls[0].init.body);
  assert.deepEqual(payload, {
    messaging_product: 'whatsapp',
    to: '919876543210',
    type: 'text',
    text: { body: 'Hello', preview_url: false }
  });

  assert.equal(result.status, 'sent');
  assert.equal(result.messageId, 'wamid.text123');
});

test('send() builds a template payload', async () => {
  const fetch = createFetchMock([jsonResponse({ messages: [{ id: 'wamid.tpl1' }] })]);
  const provider = makeProvider(fetch);

  await provider.send({
    to: '919876543210',
    type: 'template',
    template: { name: 'welcome', language: 'en_US', components: [{ type: 'body' }] }
  });

  const payload = JSON.parse(fetch.calls[0].init.body);
  assert.deepEqual(payload.template, {
    name: 'welcome',
    language: { code: 'en_US' },
    components: [{ type: 'body' }]
  });
});

test('send() builds a media payload from a link', async () => {
  const fetch = createFetchMock([jsonResponse({ messages: [{ id: 'wamid.img1' }] })]);
  const provider = makeProvider(fetch);

  await provider.send({
    to: '919876543210',
    type: 'image',
    link: 'https://example.com/photo.png',
    caption: 'A photo'
  });

  const payload = JSON.parse(fetch.calls[0].init.body);
  assert.deepEqual(payload.image, { link: 'https://example.com/photo.png', caption: 'A photo' });
});

test('send() throws a normalized error on API failure', async () => {
  const fetch = createFetchMock([
    jsonResponse({ error: { message: 'Invalid phone number' } }, { ok: false, status: 400 })
  ]);
  const provider = makeProvider(fetch);

  await assert.rejects(
    () => provider.send({ to: 'bad', type: 'text', text: 'Hi' }),
    (error) => {
      assert.equal(error.message, 'Invalid phone number');
      assert.equal(error.status, 400);
      return true;
    }
  );
});

test('send() rejects unsupported message types', async () => {
  const provider = makeProvider(createFetchMock([]));

  await assert.rejects(
    () => provider.send({ to: '919876543210', type: 'poll' }),
    /Unsupported message type/
  );
});

test('uploadMedia() posts multipart form data and returns a media id', async () => {
  const fetch = createFetchMock([jsonResponse({ id: 'media123' })]);
  const provider = makeProvider(fetch);

  const result = await provider.uploadMedia({ data: Buffer.from('abc'), mimeType: 'image/png' });

  assert.equal(fetch.calls[0].url, 'https://graph.facebook.com/v20.0/1234567890/media');
  assert.ok(fetch.calls[0].init.body instanceof FormData);
  assert.equal(result.mediaId, 'media123');
});

test('downloadMedia() resolves the media url then downloads the file', async () => {
  const fetch = createFetchMock([
    jsonResponse({ id: 'media123', url: 'https://graph.facebook.com/download/media123', mime_type: 'image/png' }),
    { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('binary-data').buffer }
  ]);
  const provider = makeProvider(fetch);

  const result = await provider.downloadMedia('media123');

  assert.equal(fetch.calls[0].url, 'https://graph.facebook.com/v20.0/media123');
  assert.equal(fetch.calls[1].url, 'https://graph.facebook.com/download/media123');
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.buffer.toString(), 'binary-data');
});

test('getPhoneNumberInfo() resolves verified name and display number', async () => {
  const fetch = createFetchMock([
    jsonResponse({ verified_name: 'Support Line', display_phone_number: '+91 88991 12345', quality_rating: 'GREEN' })
  ]);
  const provider = makeProvider(fetch);

  const info = await provider.getPhoneNumberInfo();

  assert.equal(fetch.calls[0].url, 'https://graph.facebook.com/v20.0/1234567890?fields=verified_name,display_phone_number,quality_rating');
  assert.deepEqual(info, {
    verifiedName: 'Support Line',
    displayPhoneNumber: '+91 88991 12345',
    qualityRating: 'GREEN'
  });
});

test('getPhoneNumberInfo() throws a normalized error on an invalid token', async () => {
  const fetch = createFetchMock([
    jsonResponse({ error: { message: 'Invalid OAuth access token' } }, { ok: false, status: 401 })
  ]);
  const provider = makeProvider(fetch);

  await assert.rejects(() => provider.getPhoneNumberInfo(), /Invalid OAuth access token/);
});

test('verifyWebhook() returns the challenge only when mode and token match', () => {
  const provider = makeProvider(createFetchMock([]), { verifyToken: 'secret' });

  assert.equal(
    provider.verifyWebhook({ mode: 'subscribe', token: 'secret', challenge: 'abc123' }),
    'abc123'
  );
  assert.equal(provider.verifyWebhook({ mode: 'subscribe', token: 'wrong', challenge: 'abc123' }), null);
  assert.equal(provider.verifyWebhook({ mode: 'unsubscribe', token: 'secret', challenge: 'abc123' }), null);
});

test('parseWebhookEvent() normalizes incoming messages and statuses', () => {
  const body = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: '1234567890' },
              messages: [{ id: 'wamid.in1', from: '919876543210', type: 'text' }],
              statuses: [{ id: 'wamid.out1', status: 'delivered' }]
            }
          }
        ]
      }
    ]
  };

  const { messages, statuses } = WhatsAppProvider.parseWebhookEvent(body);

  assert.equal(messages.length, 1);
  assert.equal(messages[0].id, 'wamid.in1');
  assert.equal(messages[0].metadata.phone_number_id, '1234567890');

  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].status, 'delivered');
});

test('parseWebhookEvent() returns empty arrays for an empty payload', () => {
  assert.deepEqual(WhatsAppProvider.parseWebhookEvent({}), { messages: [], statuses: [] });
});
