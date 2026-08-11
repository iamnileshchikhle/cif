import { EventEmitter } from 'node:events';

export class EventBus {
  #emitter = new EventEmitter();

  on(event, handler) {
    this.#emitter.on(event, handler);
    return this;
  }

  once(event, handler) {
    this.#emitter.once(event, handler);
    return this;
  }

  off(event, handler) {
    this.#emitter.off(event, handler);
    return this;
  }

  emit(event, payload) {
    return this.#emitter.emit(event, payload);
  }

  listenerCount(event) {
    return this.#emitter.listenerCount(event);
  }
}
