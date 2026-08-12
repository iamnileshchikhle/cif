import { Framework, createRetryPlugin, createLoggerPlugin } from 'cif';
import { instantiateProvider } from './providerOptions.js';

// Routes an outbound message through the cif Framework rather than calling
// the provider directly, so sends get the plugin pipeline: retry on
// transient upstream failures, plus server-side logging.
//
// Analytics is deliberately NOT wired in here — the Dashboard derives its
// numbers from the messages collection, which is accurate across restarts.
// A second, in-memory source of truth could only disagree with it.
export async function sendThroughPipeline({ credential, providerType, outbound, retry = {}, logger = console }) {
  const attempts = [];

  const framework = new Framework();

  const { onRetry: callerOnRetry, ...retryOptions } = retry;

  framework.use(createLoggerPlugin({ logger }));
  framework.use(
    createRetryPlugin({
      attempts: 3,
      baseDelayMs: 300,
      ...retryOptions,
      onRetry: (info) => {
        // Recorded per failed attempt so the message timeline can show that a
        // send only succeeded after retrying, rather than hiding it. A
        // caller-supplied hook still runs — it must not be shadowed by this.
        attempts.push({ attempt: info.attempt, message: info.error.message, at: new Date() });
        callerOnRetry?.(info);
      }
    })
  );

  framework.use(instantiateProvider(credential, providerType));

  const result = await framework.send({ ...outbound, provider: providerType });
  return { result, failedAttempts: attempts };
}
