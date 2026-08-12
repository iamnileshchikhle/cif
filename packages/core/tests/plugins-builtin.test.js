import test from 'node:test';
import assert from 'node:assert/strict';
import { Framework } from '../src/framework.js';
import { createLoggerPlugin } from '../src/plugins/logger.js';
import { createRetryPlugin } from '../src/plugins/retry.js';
import { createAnalyticsPlugin } from '../src/plugins/analytics.js';

function makeProvider({ failTimes = 0, error } = {}) {
  let calls = 0;
  return {
    name: 'whatsapp',
    get calls() {
      return calls;
    },
    async send() {
      calls += 1;
      if (calls <= failTimes) {
        throw error ?? Object.assign(new Error('upstream unavailable'), { status: 503 });
      }
      return { provider: 'whatsapp', status: 'sent', messageId: `id-${calls}` };
    }
  };
}

const textMessage = { provider: 'whatsapp', type: 'text', to: '+1', text: 'hi' };

/* ---------------- logger ---------------- */

test('logger plugin records send and result', async () => {
  const lines = [];
  const logger = { info: (...args) => lines.push(args), error: (...args) => lines.push(args) };

  const app = new Framework();
  app.use(createLoggerPlugin({ logger }));
  app.use(makeProvider());

  await app.send(textMessage);

  assert.equal(lines.length, 2);
  assert.equal(lines[0][0], '[cif] sending');
  assert.equal(lines[1][0], '[cif] sent');
});

test('logger plugin reports failures through logger.error', async () => {
  const errors = [];
  const logger = { info: () => {}, error: (...args) => errors.push(args) };

  const app = new Framework();
  app.use(createLoggerPlugin({ logger }));
  app.use(makeProvider({ failTimes: 1, error: new Error('nope') }));

  await assert.rejects(() => app.send(textMessage));
  assert.equal(errors[0][0], '[cif] send failed');
});

/* ---------------- retry ---------------- */

test('retry plugin is accepted by use() even though it only has wrapSend', () => {
  const app = new Framework();
  assert.doesNotThrow(() => app.use(createRetryPlugin()));
  assert.equal(app.plugins.length, 1);
});

test('retry plugin recovers from a transient failure', async () => {
  const provider = makeProvider({ failTimes: 2 });
  const app = new Framework();
  app.use(createRetryPlugin({ attempts: 3, sleep: async () => {} }));
  app.use(provider);

  const result = await app.send(textMessage);

  assert.equal(result.status, 'sent');
  assert.equal(provider.calls, 3, 'should have retried twice before succeeding');
});

test('retry plugin gives up after the configured attempts', async () => {
  const provider = makeProvider({ failTimes: 10 });
  const app = new Framework();
  app.use(createRetryPlugin({ attempts: 3, sleep: async () => {} }));
  app.use(provider);

  await assert.rejects(() => app.send(textMessage), /upstream unavailable/);
  assert.equal(provider.calls, 3);
});

test('retry plugin does not retry a 4xx — the request itself is wrong', async () => {
  const provider = makeProvider({ failTimes: 10, error: Object.assign(new Error('bad token'), { status: 401 }) });
  const app = new Framework();
  app.use(createRetryPlugin({ attempts: 5, sleep: async () => {} }));
  app.use(provider);

  await assert.rejects(() => app.send(textMessage), /bad token/);
  assert.equal(provider.calls, 1, 'a 401 must fail fast, not be retried');
});

test('retry plugin backs off exponentially', async () => {
  const delays = [];
  const provider = makeProvider({ failTimes: 3 });
  const app = new Framework();
  app.use(createRetryPlugin({ attempts: 4, baseDelayMs: 100, sleep: async (ms) => delays.push(ms) }));
  app.use(provider);

  await app.send(textMessage);
  assert.deepEqual(delays, [100, 200, 400]);
});

/* ---------------- analytics ---------------- */

test('analytics plugin counts successes and failures per provider', async () => {
  const analytics = createAnalyticsPlugin();
  const app = new Framework();
  app.use(analytics);
  app.use(makeProvider());

  await app.send(textMessage);
  await app.send(textMessage);

  const snapshot = analytics.snapshot();
  assert.equal(snapshot.attempted, 2);
  assert.equal(snapshot.succeeded, 2);
  assert.equal(snapshot.failed, 0);
  assert.equal(snapshot.byProvider.whatsapp.succeeded, 2);
});

test('analytics plugin counts a failure', async () => {
  const analytics = createAnalyticsPlugin();
  const app = new Framework();
  app.use(analytics);
  app.use(makeProvider({ failTimes: 1, error: new Error('down') }));

  await assert.rejects(() => app.send(textMessage));

  const snapshot = analytics.snapshot();
  assert.equal(snapshot.attempted, 1);
  assert.equal(snapshot.failed, 1);
  assert.equal(snapshot.succeeded, 0);
});

test('analytics flush returns totals and resets them', async () => {
  const flushed = [];
  const analytics = createAnalyticsPlugin({ onFlush: (s) => flushed.push(s) });
  const app = new Framework();
  app.use(analytics);
  app.use(makeProvider());

  await app.send(textMessage);
  const snapshot = analytics.flush();

  assert.equal(snapshot.attempted, 1);
  assert.equal(flushed.length, 1);
  assert.equal(analytics.snapshot().attempted, 0, 'counters reset after flush');
});

/* ---------------- composition ---------------- */

test('retry and analytics compose: one logical send, several attempts', async () => {
  const analytics = createAnalyticsPlugin();
  const provider = makeProvider({ failTimes: 2 });

  const app = new Framework();
  app.use(analytics);
  app.use(createRetryPlugin({ attempts: 3, sleep: async () => {} }));
  app.use(provider);

  await app.send(textMessage);

  const snapshot = analytics.snapshot();
  assert.equal(provider.calls, 3, 'the provider was hit three times');
  assert.equal(snapshot.attempted, 1, 'but it counts as a single logical send');
  assert.equal(snapshot.succeeded, 1);
  assert.equal(snapshot.failed, 0, 'retried-then-succeeded must not be recorded as a failure');
});

test('a plugin blocking a send still short-circuits with retry registered', async () => {
  const provider = makeProvider();
  const app = new Framework();
  app.use({ name: 'gate', beforeSend: () => false });
  app.use(createRetryPlugin({ attempts: 3, sleep: async () => {} }));
  app.use(provider);

  const result = await app.send(textMessage);

  assert.equal(result.status, 'blocked');
  assert.equal(provider.calls, 0, 'the provider must never be called');
});

test('a throwing onError hook does not mask the original error', async () => {
  const app = new Framework();
  app.use({
    name: 'bad-hook',
    onError() {
      throw new Error('the hook itself is broken');
    }
  });
  app.use(makeProvider({ failTimes: 1, error: new Error('real failure') }));

  await assert.rejects(() => app.send(textMessage), /real failure/);
});
