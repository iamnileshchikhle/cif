import test from 'node:test';
import assert from 'node:assert/strict';
import { EmailProvider } from '../../src/providers/email.js';

function makeTransporter({ sendMailImpl, verifyImpl } = {}) {
  const calls = { sendMail: [], verify: 0 };
  return {
    calls,
    sendMail: async (options) => {
      calls.sendMail.push(options);
      if (sendMailImpl) return sendMailImpl(options);
      return { messageId: 'msg-1' };
    },
    verify: async () => {
      calls.verify += 1;
      if (verifyImpl) return verifyImpl();
      return true;
    }
  };
}

function makeProvider(transporter, overrides = {}) {
  return new EmailProvider({
    smtpHost: 'smtp.example.com',
    smtpPort: 587,
    smtpUser: 'user@example.com',
    smtpPassword: 'app-password',
    fromAddress: 'no-reply@example.com',
    transporter,
    ...overrides
  });
}

test('send() rejects when required config is missing', async () => {
  const transporter = makeTransporter();
  const provider = makeProvider(transporter, { smtpHost: undefined });

  await assert.rejects(() => provider.send({ to: 'a@b.com', subject: 'Hi', text: 'hi' }), /not configured/);
  assert.equal(transporter.calls.sendMail.length, 0);
});

test('send() calls the transporter with from/to/subject/text/html and normalizes the response', async () => {
  const transporter = makeTransporter();
  const provider = makeProvider(transporter);

  const result = await provider.send({ to: 'customer@example.com', subject: 'Welcome', text: 'Hi there', html: '<p>Hi there</p>' });

  assert.deepEqual(transporter.calls.sendMail[0], {
    from: 'no-reply@example.com',
    to: 'customer@example.com',
    subject: 'Welcome',
    text: 'Hi there',
    html: '<p>Hi there</p>'
  });
  assert.equal(result.status, 'sent');
  assert.equal(result.messageId, 'msg-1');
});

test('verifyConnection() calls transporter.verify() and reports success', async () => {
  const transporter = makeTransporter();
  const provider = makeProvider(transporter);

  const result = await provider.verifyConnection();

  assert.equal(transporter.calls.verify, 1);
  assert.deepEqual(result, { verified: true });
});

test('verifyConnection() propagates a failed verification', async () => {
  const transporter = makeTransporter({
    verifyImpl: () => {
      throw new Error('Invalid login credentials');
    }
  });
  const provider = makeProvider(transporter);

  await assert.rejects(() => provider.verifyConnection(), /Invalid login credentials/);
});
