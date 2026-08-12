// Retries a failed send with exponential backoff.
//
// Only transient failures are retried. A 4xx from a provider means the
// request itself is wrong (bad token, malformed number) — retrying it just
// repeats the same rejection, so those fail fast.
const DEFAULT_RETRYABLE = (error) => {
  const status = error?.status;
  if (status === undefined) return true; // network/timeout — worth retrying
  if (status === 429) return true; // rate limited
  return status >= 500;
};

export function createRetryPlugin({ attempts = 3, baseDelayMs = 200, isRetryable = DEFAULT_RETRYABLE, sleep, onRetry } = {}) {
  const wait = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  return {
    name: 'retry',

    // The framework calls this instead of provider.send() when present, so the
    // plugin owns the attempt loop.
    async wrapSend(context, send) {
      let lastError;

      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          return await send();
        } catch (error) {
          lastError = error;

          if (attempt === attempts || !isRetryable(error)) {
            throw error;
          }

          // Reported per failed attempt. The framework's onError hook only
          // fires once retries are exhausted, so without this a caller can't
          // tell a first-try success from one that needed three goes.
          onRetry?.({ attempt, error, willRetry: true });

          // Exponential backoff: 200ms, 400ms, 800ms, …
          await wait(baseDelayMs * 2 ** (attempt - 1));
        }
      }

      throw lastError;
    }
  };
}
