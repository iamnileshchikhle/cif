import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMessage, asText } from '../src/message-preview.js';

// The regression this file exists for: an inbound WhatsApp reply is stored in
// Meta's own shape, where `text` is an object. Returning it put an object into
// JSX, which React refuses to render — and because nothing caught it, the
// whole console went blank instead of just that row.
test('an inbound WhatsApp reply previews its body, not the wrapper object', () => {
  const inbound = {
    direction: 'inbound',
    type: 'text',
    payload: {
      from: '919876543210',
      id: 'wamid.ABC',
      type: 'text',
      text: { body: 'Do you still have the blue one in stock?' }
    }
  };

  assert.equal(summarizeMessage(inbound), 'Do you still have the blue one in stock?');
});

test('every payload shape we store previews as a string', () => {
  const cases = [
    [{ type: 'text', payload: { text: 'plain outbound text' } }, 'plain outbound text'],
    [{ type: 'text', payload: { text: { body: 'inbound whatsapp' } } }, 'inbound whatsapp'],
    [{ type: 'template', payload: { template: { name: 'order_shipped' } } }, 'template: order_shipped'],
    [{ type: 'text', payload: { subject: 'Your invoice' } }, 'Your invoice'],
    [{ type: 'image', payload: { link: 'https://example.com/a.png' } }, 'https://example.com/a.png'],
    [{ type: 'image', payload: { caption: 'the blue one' } }, 'the blue one'],
    // Nothing recognizable: fall back to the type rather than rendering junk.
    [{ type: 'sticker', payload: { sticker: { id: '123', mime_type: 'image/webp' } } }, 'sticker'],
    [{ type: 'location', payload: {} }, 'location']
  ];

  for (const [message, expected] of cases) {
    const result = summarizeMessage(message);
    assert.equal(result, expected);
    assert.equal(typeof result, 'string', `${JSON.stringify(message.payload)} did not preview as a string`);
  }
});

test('summarize always returns a string, whatever the payload holds', () => {
  // Providers can add fields at any time; none of them may reach JSX as objects.
  const hostile = [
    { type: 'text', payload: { text: { preview_url: true } } },
    { type: 'text', payload: { text: ['an', 'array'] } },
    { type: 'text', payload: { text: null, subject: { weird: true } } },
    { type: 'text', payload: null },
    { type: 'text' },
    {},
    undefined
  ];

  for (const message of hostile) {
    assert.equal(typeof summarizeMessage(message), 'string', `${JSON.stringify(message)} did not preview as a string`);
  }
});

test('asText accepts strings and Meta bodies, and rejects everything else', () => {
  assert.equal(asText('hello'), 'hello');
  assert.equal(asText({ body: 'hello' }), 'hello');
  assert.equal(asText(42), '42');
  assert.equal(asText({ body: { nested: true } }), null);
  assert.equal(asText({ other: 'field' }), null);
  assert.equal(asText([]), null);
  assert.equal(asText(null), null);
  assert.equal(asText(undefined), null);
});
