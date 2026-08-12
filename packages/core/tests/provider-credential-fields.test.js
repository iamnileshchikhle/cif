import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDER_CREDENTIAL_FIELDS, getProviderCredentialFields } from '../src/provider-credential-fields.js';
import { TEMPLATE_PROVIDER_TYPES } from '../src/template-capabilities.js';

test('defines credential fields for every known provider type', () => {
  for (const type of TEMPLATE_PROVIDER_TYPES) {
    assert.ok(PROVIDER_CREDENTIAL_FIELDS[type], `missing credential fields for ${type}`);
  }
});

test('every field has a key, label, secret flag, and required flag', () => {
  for (const definition of Object.values(PROVIDER_CREDENTIAL_FIELDS)) {
    for (const field of definition.fields) {
      assert.equal(typeof field.key, 'string');
      assert.equal(typeof field.label, 'string');
      assert.equal(typeof field.secret, 'boolean');
      assert.equal(typeof field.required, 'boolean');
    }
  }
});

test('getProviderCredentialFields throws for an unknown provider type', () => {
  assert.throws(() => getProviderCredentialFields('carrier-pigeon'), /Unknown provider type/);
});

test('getProviderCredentialFields returns the whatsapp field set', () => {
  const definition = getProviderCredentialFields('whatsapp');
  assert.deepEqual(
    definition.fields.map((f) => f.key),
    ['accessToken', 'phoneNumberId', 'wabaId', 'verifyToken']
  );
});
