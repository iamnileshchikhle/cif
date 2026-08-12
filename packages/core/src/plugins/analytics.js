// In-memory counters for sends, successes, failures, and blocks — broken
// down by provider. Intended for a metrics endpoint or a periodic flush;
// it deliberately holds no history, only totals.
export function createAnalyticsPlugin({ onFlush } = {}) {
  const counters = { attempted: 0, succeeded: 0, failed: 0, blocked: 0, byProvider: {} };

  function bump(provider, key) {
    counters[key] += 1;
    counters.byProvider[provider] ??= { attempted: 0, succeeded: 0, failed: 0, blocked: 0 };
    counters.byProvider[provider][key] += 1;
  }

  return {
    name: 'analytics',

    beforeSend(context) {
      bump(context.message.provider, 'attempted');
      return true;
    },

    afterSend(context, result) {
      bump(context.message.provider, result?.status === 'blocked' ? 'blocked' : 'succeeded');
    },

    onError(context) {
      bump(context.message.provider, 'failed');
    },

    snapshot() {
      return structuredClone(counters);
    },

    flush() {
      const snapshot = structuredClone(counters);
      counters.attempted = 0;
      counters.succeeded = 0;
      counters.failed = 0;
      counters.blocked = 0;
      counters.byProvider = {};
      onFlush?.(snapshot);
      return snapshot;
    }
  };
}
