import test from 'node:test';
import assert from 'node:assert/strict';
import { SmsProvider } from '../../src/providers/sms.js';

function makeClient({ createImpl, fetchImpl } = {}) {
  const calls = { create: [], accountFetch: [] };
  return {
    calls,
    messages: {
      create: async (options) => {
        calls.create.push(options);
        if (createImpl) return createImpl(options);
        return { sid: 'SM123', status: 'queued' };
      }
    },
    api: {
      accounts: (sid) => ({
        fetch: async () => {
          calls.accountFetch.push(sid);
          if (fetchImpl) return fetchImpl(sid);
          return { friendlyName: 'Test Account', status: 'active' };
        }
      })
    }
  };
}

function makeProvider(client, overrides = {}) {
  return new SmsProvider({
    accountSid: 'AC_test',
    authToken: 'test-auth-token',
    fromNumber: '+15550001111',
    client,
    ...overrides
  });
}

test('send() rejects when required config is missing', async () => {
  const client = makeClient();
  const provider = makeProvider(client, { fromNumber: undefined });

  await assert.rejects(() => provider.send({ to: '+15551234567', text: 'hi' }), /not configured/);
  assert.equal(client.calls.create.length, 0);
});

test('send() calls messages.create with to/from/body and normalizes the response', async () => {
  const client = makeClient();
  const provider = makeProvider(client);

  const result = await provider.send({ to: '+15551234567', text: 'Your code is 4242' });

  assert.deepEqual(client.calls.create[0], { to: '+15551234567', from: '+15550001111', body: 'Your code is 4242' });
  assert.equal(result.status, 'queued');
  assert.equal(result.messageId, 'SM123');
});

test('verifyAccount() fetches the account and reports its status', async () => {
  const client = makeClient();
  const provider = makeProvider(client);

  const result = await provider.verifyAccount();

  assert.deepEqual(client.calls.accountFetch, ['AC_test']);
  assert.deepEqual(result, { verified: true, friendlyName: 'Test Account', status: 'active' });
});
