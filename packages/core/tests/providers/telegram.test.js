import test from 'node:test';
import assert from 'node:assert/strict';
import { TelegramProvider } from '../../src/providers/telegram.js';

function makeBot({ sendMessageImpl, getMeImpl } = {}) {
  const calls = { sendMessage: [], getMe: 0 };
  return {
    calls,
    telegram: {
      sendMessage: async (chatId, text) => {
        calls.sendMessage.push({ chatId, text });
        if (sendMessageImpl) return sendMessageImpl(chatId, text);
        return { message_id: 42 };
      },
      getMe: async () => {
        calls.getMe += 1;
        if (getMeImpl) return getMeImpl();
        return { username: 'cif_test_bot', id: 987654321 };
      }
    }
  };
}

function makeProvider(bot, overrides = {}) {
  return new TelegramProvider({ botToken: 'test-bot-token', bot, ...overrides });
}

test('send() rejects when required config is missing', async () => {
  const bot = makeBot();
  const provider = makeProvider(bot, { botToken: undefined });

  await assert.rejects(() => provider.send({ to: '12345', text: 'hi' }), /not configured/);
  assert.equal(bot.calls.sendMessage.length, 0);
});

test('send() calls telegram.sendMessage and normalizes the response', async () => {
  const bot = makeBot();
  const provider = makeProvider(bot);

  const result = await provider.send({ to: '12345', text: 'Order shipped!' });

  assert.deepEqual(bot.calls.sendMessage[0], { chatId: '12345', text: 'Order shipped!' });
  assert.equal(result.status, 'sent');
  assert.equal(result.messageId, '42');
});

test('getBotInfo() calls telegram.getMe() and reports identity', async () => {
  const bot = makeBot();
  const provider = makeProvider(bot);

  const result = await provider.getBotInfo();

  assert.equal(bot.calls.getMe, 1);
  assert.deepEqual(result, { verified: true, username: 'cif_test_bot', id: 987654321 });
});
