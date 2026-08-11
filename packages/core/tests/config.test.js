import test from 'node:test';
import assert from 'node:assert/strict';
import { Config } from '../src/index.js';

test('config reads nested values with dot paths', () => {
  const config = new Config({ provider: { whatsapp: { timeout: 5000 } } });

  assert.equal(config.get('provider.whatsapp.timeout'), 5000);
  assert.equal(config.get('provider.whatsapp.missing', 'fallback'), 'fallback');
});

test('config overrides win over defaults', () => {
  const config = new Config({ retries: 1 }, { retries: 3 });

  assert.equal(config.get('retries'), 3);
});

test('config set writes nested values and has() reflects them', () => {
  const config = new Config();

  assert.equal(config.has('provider.whatsapp.token'), false);

  config.set('provider.whatsapp.token', 'abc');

  assert.equal(config.has('provider.whatsapp.token'), true);
  assert.equal(config.get('provider.whatsapp.token'), 'abc');
});

test('config toObject returns an independent copy', () => {
  const config = new Config({ retries: 1 });
  const snapshot = config.toObject();

  snapshot.retries = 99;

  assert.equal(config.get('retries'), 1);
});

test('Config.fromEnv maps prefixed env vars into nested config', () => {
  process.env.CIF_TEST_PROVIDER__TOKEN = 'env-token';

  const config = Config.fromEnv('CIF_TEST');

  assert.equal(config.get('provider.token'), 'env-token');

  delete process.env.CIF_TEST_PROVIDER__TOKEN;
});
