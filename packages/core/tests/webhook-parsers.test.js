import test from 'node:test';
import assert from 'node:assert/strict';
import { SmsProvider } from '../src/providers/sms.js';
import { TelegramProvider } from '../src/providers/telegram.js';
import { renderTemplateBody } from '../src/message-capabilities.js';

/* ---------------- Twilio (SMS) ---------------- */

test('Twilio delivery status is normalized onto our status vocabulary', () => {
  const { statuses, messages } = SmsProvider.parseWebhookEvent({
    MessageSid: 'SM123',
    MessageStatus: 'delivered',
    To: '+15551234567'
  });

  assert.equal(messages.length, 0);
  assert.deepEqual(statuses, [{ id: 'SM123', status: 'delivered', rawStatus: 'delivered' }]);
});

test('Twilio undelivered maps to failed, not a made-up status', () => {
  const { statuses } = SmsProvider.parseWebhookEvent({ MessageSid: 'SM1', MessageStatus: 'undelivered' });
  assert.equal(statuses[0].status, 'failed');
  assert.equal(statuses[0].rawStatus, 'undelivered', 'the provider’s own wording is preserved');
});

test('Twilio queued/sending collapse onto queued/sent', () => {
  assert.equal(SmsProvider.parseWebhookEvent({ MessageSid: 'a', MessageStatus: 'queued' }).statuses[0].status, 'queued');
  assert.equal(SmsProvider.parseWebhookEvent({ MessageSid: 'b', MessageStatus: 'sending' }).statuses[0].status, 'sent');
});

test('Twilio inbound SMS is parsed as a message, not a status', () => {
  const { messages, statuses } = SmsProvider.parseWebhookEvent({
    MessageSid: 'SM999',
    From: '+15550001111',
    To: '+15559998888',
    Body: 'Hello back'
  });

  assert.equal(statuses.length, 0);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].from, '+15550001111');
  assert.equal(messages[0].text.body, 'Hello back');
});

test('Twilio legacy SmsStatus/SmsSid fields are handled', () => {
  const { statuses } = SmsProvider.parseWebhookEvent({ SmsSid: 'SM7', SmsStatus: 'sent' });
  assert.deepEqual(statuses[0], { id: 'SM7', status: 'sent', rawStatus: 'sent' });
});

test('an unrecognised Twilio payload yields nothing rather than throwing', () => {
  assert.deepEqual(SmsProvider.parseWebhookEvent({}), { messages: [], statuses: [] });
  assert.deepEqual(SmsProvider.parseWebhookEvent(), { messages: [], statuses: [] });
});

/* ---------------- Telegram ---------------- */

test('Telegram update is parsed into an inbound message addressed by chat id', () => {
  const { messages, statuses } = TelegramProvider.parseWebhookEvent({
    update_id: 1,
    message: {
      message_id: 42,
      from: { id: 111, username: 'asha' },
      chat: { id: 999 },
      text: 'Hi there'
    }
  });

  assert.equal(statuses.length, 0, 'Telegram has no delivery receipts');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].id, '42');
  assert.equal(messages[0].from, '999', 'replies go to the chat, so chat.id is the address');
  assert.equal(messages[0].text.body, 'Hi there');
  assert.equal(messages[0].senderUsername, 'asha');
});

test('Telegram edited messages and channel posts are also parsed', () => {
  const edited = TelegramProvider.parseWebhookEvent({ edited_message: { message_id: 5, chat: { id: 1 }, text: 'edited' } });
  assert.equal(edited.messages[0].text.body, 'edited');

  const post = TelegramProvider.parseWebhookEvent({ channel_post: { message_id: 6, chat: { id: 2 }, text: 'posted' } });
  assert.equal(post.messages[0].text.body, 'posted');
});

test('a non-text Telegram message is still recorded, typed as other', () => {
  const { messages } = TelegramProvider.parseWebhookEvent({
    message: { message_id: 7, chat: { id: 3 }, photo: [{ file_id: 'x' }] }
  });
  assert.equal(messages[0].type, 'other');
});

test('an empty Telegram update yields nothing rather than throwing', () => {
  assert.deepEqual(TelegramProvider.parseWebhookEvent({}), { messages: [], statuses: [] });
  assert.deepEqual(TelegramProvider.parseWebhookEvent(), { messages: [], statuses: [] });
});

/* ---------------- local template rendering ---------------- */

test('renderTemplateBody substitutes positional variables', () => {
  assert.equal(renderTemplateBody('Hi {{1}}, order {{2}} shipped.', ['Asha', '48213']), 'Hi Asha, order 48213 shipped.');
});

test('renderTemplateBody reuses a value for a repeated placeholder', () => {
  assert.equal(renderTemplateBody('{{1}} and again {{1}}', ['x']), 'x and again x');
});

test('renderTemplateBody leaves a placeholder intact when no value is supplied', () => {
  assert.equal(renderTemplateBody('Hi {{1}}, order {{2}}', ['Asha']), 'Hi Asha, order {{2}}');
  assert.equal(renderTemplateBody('Hi {{1}}', []), 'Hi {{1}}');
});

test('renderTemplateBody handles an empty or missing body', () => {
  assert.equal(renderTemplateBody('', ['x']), '');
  assert.equal(renderTemplateBody(undefined, ['x']), '');
});
