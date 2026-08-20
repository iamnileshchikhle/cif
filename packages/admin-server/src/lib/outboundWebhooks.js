import crypto from 'node:crypto';
import { WebhookEndpoint, AUTO_DISABLE_AFTER_FAILURES } from '../models/WebhookEndpoint.js';
import { WebhookDelivery } from '../models/WebhookDelivery.js';
import { decryptSecret } from './crypto.js';
import { notifyWebhookError } from './notifications.js';

// Backoff schedule, indexed by the attempt that just failed. Front-loaded so a
// partner's brief restart costs seconds, then widening so a genuine outage
// isn't hammered. Six attempts spans a little over an hour.
const RETRY_DELAYS_MS = [10_000, 30_000, 2 * 60_000, 10 * 60_000, 60 * 60_000];

const REQUEST_TIMEOUT_MS = 10_000;

// How many due deliveries one sweep will take on. Bounded so a backlog is
// worked through steadily instead of opening thousands of sockets at once.
const SWEEP_BATCH_SIZE = 25;

export function generateWebhookSecret() {
  return `whsec_${crypto.randomBytes(24).toString('base64url')}`;
}

/**
 * The signature a partner verifies. Signing `timestamp.body` rather than the
 * body alone is what makes a captured request useless later: the partner
 * rejects anything whose timestamp is outside their tolerance, and an attacker
 * can't re-sign a fresh timestamp without the secret.
 */
export function signPayload({ secret, timestamp, body }) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/**
 * The `data` half of every message event. Shared by all three event types so a
 * partner writes one parser, not three — and so adding a field can't
 * accidentally reach only one of the call sites.
 */
export function serializeMessage(message) {
  return {
    id: String(message._id ?? message.id),
    direction: message.direction,
    providerType: message.providerType,
    status: message.status,
    type: message.type,
    to: message.toAddress ?? null,
    from: message.fromAddress ?? null,
    providerMessageId: message.providerMessageId ?? null,
    payload: message.payload ?? {},
    error: message.error ?? null,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt
  };
}

/**
 * Queues an event to every enabled endpoint in the organization that subscribes
 * to it, then kicks off delivery in the background.
 *
 * Fire-and-forget by design: this is called from the provider webhook receiver
 * and the send path, and a partner's broken endpoint must never turn either of
 * those into a failed request.
 */
export function dispatchEvent({ organizationId, eventType, data }) {
  queueEvent({ organizationId, eventType, data })
    .then((deliveries) => {
      if (deliveries.length > 0) processDueDeliveries().catch(() => {});
    })
    .catch((error) => {
      console.error(`outbound webhook dispatch failed for ${eventType}:`, error.message);
    });
}

async function resolveSubscribers({ organizationId, eventType, data }) {
  const subscribed = await WebhookEndpoint.find({ organizationId, enabled: true, eventTypes: eventType });

  // `message.status` is narrowed further by the statuses each endpoint asked
  // for — subscribing to the event type alone would send every transition.
  if (eventType !== 'message.status') return subscribed;
  return subscribed.filter((endpoint) => endpoint.statuses.includes(data.status));
}

/**
 * Creates the delivery rows for an event without sending them.
 *
 * `endpoints` overrides subscription matching — used by the "send test event"
 * button, where the partner is asking about one specific URL rather than about
 * who is subscribed to what.
 */
export async function queueEvent({ organizationId, eventType, data, endpoints: override }) {
  const endpoints = override ?? (await resolveSubscribers({ organizationId, eventType, data }));
  if (endpoints.length === 0) return [];

  const eventId = crypto.randomUUID();
  const payload = {
    id: eventId,
    type: eventType,
    createdAt: new Date().toISOString(),
    organizationId: String(organizationId),
    data
  };

  // One row per endpoint, all sharing the event id — two partners subscribed to
  // the same event should see the same id for it.
  return WebhookDelivery.insertMany(
    endpoints.map((endpoint) => ({
      organizationId,
      endpointId: endpoint.id,
      eventType,
      eventId,
      payload
    }))
  );
}

// This text is what the partner reads in the delivery log when their endpoint
// didn't answer, so it has to name the actual problem. undici reports every
// transport failure as a bare "fetch failed" and hides the real reason
// (ECONNREFUSED, DNS, TLS) on `cause`.
function describeFetchFailure(error) {
  if (error.name === 'TimeoutError') return `No response within ${REQUEST_TIMEOUT_MS / 1000}s`;

  const cause = error.cause;
  if (cause?.code === 'ECONNREFUSED') return 'Connection refused — nothing is listening at that URL';
  if (cause?.code === 'ENOTFOUND') return 'Host not found — check the domain in the URL';
  if (cause?.code === 'ECONNRESET') return 'The connection was reset before a response arrived';
  if (cause?.code === 'CERT_HAS_EXPIRED') return "The endpoint's TLS certificate has expired";
  if (cause?.message) return `${error.message}: ${cause.message}`;

  return error.message;
}

/**
 * Delivers one row. Claims it first, so concurrent sweeps (or two app
 * instances) can't double-send: the claim only succeeds for whoever flips
 * 'pending' to 'sending' first.
 */
export async function deliverOne(deliveryId, { fetchImpl = fetch } = {}) {
  const delivery = await WebhookDelivery.findOneAndUpdate(
    { _id: deliveryId, status: 'pending' },
    { status: 'sending' },
    { new: true }
  );
  if (!delivery) return null;

  const endpoint = await WebhookEndpoint.findById(delivery.endpointId);
  if (!endpoint || !endpoint.enabled) {
    delivery.status = 'failed';
    delivery.error = endpoint ? 'Endpoint is disabled' : 'Endpoint no longer exists';
    await delivery.save();
    return delivery;
  }

  const body = JSON.stringify(delivery.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signPayload({ secret: decryptSecret(endpoint.secretEncrypted), timestamp, body });

  const startedAt = Date.now();
  let responseStatus = null;
  let failure = null;

  try {
    const response = await fetchImpl(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'CIF-Webhooks/1.0',
        'X-CIF-Event': delivery.eventType,
        'X-CIF-Delivery': delivery.eventId,
        'X-CIF-Timestamp': String(timestamp),
        'X-CIF-Signature': `sha256=${signature}`
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    responseStatus = response.status;
    if (!response.ok) {
      failure = `Endpoint responded ${response.status}`;
    }
  } catch (error) {
    failure = describeFetchFailure(error);
  }

  delivery.attempt += 1;
  delivery.responseStatus = responseStatus;
  delivery.attempts.push({ at: new Date(), responseStatus, durationMs: Date.now() - startedAt, error: failure });

  if (!failure) {
    delivery.status = 'delivered';
    delivery.deliveredAt = new Date();
    delivery.error = undefined;
  } else if (delivery.attempt >= delivery.maxAttempts) {
    delivery.status = 'failed';
    delivery.error = failure;

    // Out of attempts means this event is gone for good — the partner will
    // never see it, and nothing in the console announces that on its own.
    notifyWebhookError({
      organizationId: delivery.organizationId,
      throttleKey: `delivery-failed:${endpoint.id}`,
      subject: `[CIF] Webhook delivery to ${endpoint.label} failed permanently`,
      lines: [
        `A ${delivery.eventType} event could not be delivered after ${delivery.attempt} attempts and has been given up on.`,
        '',
        `Endpoint: ${endpoint.label} (${endpoint.url})`,
        `Event:    ${delivery.eventType} (${delivery.eventId})`,
        `Error:    ${failure}`,
        '',
        'Open Webhooks -> Outgoing in CIF to inspect the delivery log and replay it once the endpoint is healthy.',
        '',
        'Further failures on this endpoint are grouped into one alert for the next 30 minutes.'
      ]
    });
  } else {
    delivery.status = 'pending';
    delivery.error = failure;
    const delay = RETRY_DELAYS_MS[Math.min(delivery.attempt - 1, RETRY_DELAYS_MS.length - 1)];
    delivery.nextAttemptAt = new Date(Date.now() + delay);
  }

  await delivery.save();
  await recordEndpointHealth(endpoint, failure);

  return delivery;
}

// Success resets the failure streak; a run of failures eventually parks the
// endpoint so we stop spending attempts on a URL that clearly isn't coming back.
async function recordEndpointHealth(endpoint, failure) {
  endpoint.lastDeliveryAt = new Date();

  if (failure) {
    endpoint.consecutiveFailures += 1;
    endpoint.lastStatus = 'failed';
    endpoint.lastError = failure;

    if (endpoint.consecutiveFailures >= AUTO_DISABLE_AFTER_FAILURES) {
      endpoint.enabled = false;
      endpoint.autoDisabledAt = new Date();

      // Terminal and rare, and from here on *every* event is dropped rather
      // than retried — so this one ignores the cooldown.
      notifyWebhookError({
        organizationId: endpoint.organizationId,
        force: true,
        subject: `[CIF] Webhook endpoint ${endpoint.label} has been disabled`,
        lines: [
          `CIF has stopped sending events to ${endpoint.label} after ${endpoint.consecutiveFailures} consecutive failures.`,
          '',
          `Endpoint: ${endpoint.url}`,
          `Last error: ${failure}`,
          '',
          'No further events will be sent to it, and events raised while it is off are not resent.',
          'Fix the receiver, then re-enable it under Webhooks -> Outgoing in CIF.'
        ]
      });
    }
  } else {
    endpoint.consecutiveFailures = 0;
    endpoint.lastStatus = 'delivered';
    endpoint.lastError = undefined;
  }

  await endpoint.save();
}

/**
 * Works through everything that's due. Exported so tests can drive delivery
 * deterministically instead of waiting on the interval.
 */
export async function processDueDeliveries({ now = new Date(), fetchImpl = fetch } = {}) {
  const due = await WebhookDelivery.find({ status: 'pending', nextAttemptAt: { $lte: now } })
    .sort({ nextAttemptAt: 1 })
    .limit(SWEEP_BATCH_SIZE)
    .select('_id');

  const results = [];
  for (const { _id } of due) {
    results.push(await deliverOne(_id, { fetchImpl }));
  }
  return results.filter(Boolean);
}

/**
 * Catches up on retries whose backoff elapsed while nothing was running — the
 * reason deliveries are persisted rather than kept on a timer in memory.
 */
export function startWebhookSweeper({ intervalMs = 30_000 } = {}) {
  const timer = setInterval(() => {
    processDueDeliveries().catch((error) => console.error('webhook sweep failed:', error.message));
  }, intervalMs);

  // Never hold the process open on our own schedule.
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Puts a delivery back in the queue by hand, from the console. Resets the
 * attempt counter so a redelivery gets the full retry schedule again.
 */
export async function replayDelivery(delivery) {
  delivery.status = 'pending';
  delivery.attempt = 0;
  delivery.nextAttemptAt = new Date();
  delivery.error = undefined;
  await delivery.save();

  processDueDeliveries().catch(() => {});
  return delivery;
}
