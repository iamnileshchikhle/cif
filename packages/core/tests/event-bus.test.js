import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/index.js';

test('event bus delivers payloads to listeners', () => {
  const bus = new EventBus();
  const received = [];

  bus.on('message:sent', (payload) => received.push(payload));
  bus.emit('message:sent', { id: 1 });

  assert.deepEqual(received, [{ id: 1 }]);
});

test('event bus once() only fires a single time', () => {
  const bus = new EventBus();
  let calls = 0;

  bus.once('tick', () => {
    calls += 1;
  });

  bus.emit('tick');
  bus.emit('tick');

  assert.equal(calls, 1);
});

test('event bus off() removes a listener', () => {
  const bus = new EventBus();
  let calls = 0;
  const handler = () => {
    calls += 1;
  };

  bus.on('tick', handler);
  bus.off('tick', handler);
  bus.emit('tick');

  assert.equal(calls, 0);
});

test('event bus reports listener counts', () => {
  const bus = new EventBus();

  assert.equal(bus.listenerCount('tick'), 0);
  bus.on('tick', () => {});
  assert.equal(bus.listenerCount('tick'), 1);
});
