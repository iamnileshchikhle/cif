import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTemplatePayload, assertValidForSubmission, extractVariableNumbers } from '../src/template-validation.js';

test('validateTemplatePayload requires a name', () => {
  const errors = validateTemplatePayload('sms', { body: 'hi' });
  assert.ok(errors.includes('name is required'));
});

test('validateTemplatePayload enforces the Meta naming pattern only for approval-gated providers', () => {
  const whatsappErrors = validateTemplatePayload('whatsapp', { name: 'Order Confirmation', language: 'en_US', category: 'utility' });
  assert.ok(whatsappErrors.some((e) => e.includes('lowercase letters')));

  const smsErrors = validateTemplatePayload('sms', { name: 'Order Confirmation' });
  assert.ok(!smsErrors.some((e) => e.includes('lowercase letters')));
});

test('validateTemplatePayload requires language and category for whatsapp', () => {
  const errors = validateTemplatePayload('whatsapp', { name: 'order_confirmation' });
  assert.ok(errors.includes('language is required for this provider type'));
  assert.ok(errors.includes('category is required for this provider type'));
});

test('validateTemplatePayload rejects an invalid category', () => {
  const errors = validateTemplatePayload('whatsapp', { name: 'order_confirmation', language: 'en_US', category: 'spammy' });
  assert.ok(errors.some((e) => e.startsWith('category must be one of')));
});

test('validateTemplatePayload requires subject for email', () => {
  const errors = validateTemplatePayload('email', { name: 'welcome_email' });
  assert.ok(errors.includes('subject is required for this provider type'));
});

test('validateTemplatePayload flags an over-length sms body without blocking other fields', () => {
  const errors = validateTemplatePayload('sms', { name: 'reminder', body: 'x'.repeat(200) });
  assert.ok(errors.some((e) => e.includes('160 characters')));
});

test('assertValidForSubmission throws for provider types with no approval process', () => {
  assert.throws(() => assertValidForSubmission('sms', { name: 'reminder', body: 'hi' }), /don't go through an approval process/);
});

test('assertValidForSubmission throws when body is missing', () => {
  assert.throws(
    () => assertValidForSubmission('whatsapp', { name: 'order_confirmation', language: 'en_US', category: 'utility' }),
    /body is required before submitting/
  );
});

test('assertValidForSubmission throws when a variable body has no example values', () => {
  assert.throws(
    () =>
      assertValidForSubmission('whatsapp', {
        name: 'order_confirmation',
        language: 'en_US',
        category: 'utility',
        body: 'Hi {{1}}, your order {{2}} shipped.'
      }),
    /example value for each one/
  );
});

test('assertValidForSubmission passes for a fully valid whatsapp template', () => {
  assert.doesNotThrow(() =>
    assertValidForSubmission('whatsapp', {
      name: 'order_confirmation',
      language: 'en_US',
      category: 'utility',
      body: 'Hi {{1}}, your order {{2}} shipped.',
      exampleValues: ['Asha', '48213']
    })
  );
});

test('extractVariableNumbers finds and dedupes numbered placeholders in order', () => {
  assert.deepEqual(extractVariableNumbers('Hi {{1}}, order {{2}} — thanks {{1}}!'), [1, 2]);
  assert.deepEqual(extractVariableNumbers('No variables here.'), []);
  assert.deepEqual(extractVariableNumbers(''), []);
  assert.deepEqual(extractVariableNumbers(undefined), []);
});
