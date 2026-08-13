import mongoose from 'mongoose';
import { OUTBOUND_EVENT_TYPES } from './WebhookEndpoint.js';

const attemptSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    responseStatus: { type: Number },
    durationMs: { type: Number },
    error: { type: String }
  },
  { _id: false }
);

// One row per (event, endpoint) pair. Persisted rather than held in memory so
// a restart mid-backoff doesn't silently drop a partner's events — the sweeper
// picks up whatever is due, whichever process wrote it.
const webhookDeliverySchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    endpointId: { type: mongoose.Schema.Types.ObjectId, ref: 'WebhookEndpoint', required: true, index: true },

    eventType: { type: String, required: true, enum: [...OUTBOUND_EVENT_TYPES, 'ping'] },
    // Stable across retries, sent as X-CIF-Delivery. The partner dedupes on it,
    // since at-least-once delivery means they can legitimately see it twice.
    eventId: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },

    // 'sending' is a claim marker: the sweeper flips pending -> sending
    // atomically so two workers can't deliver the same row twice.
    status: { type: String, enum: ['pending', 'sending', 'delivered', 'failed'], default: 'pending', index: true },

    attempt: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 6 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    deliveredAt: { type: Date },

    responseStatus: { type: Number },
    error: { type: String },
    attempts: { type: [attemptSchema], default: [] }
  },
  { timestamps: true }
);

// The sweeper's only query: due work, oldest first.
webhookDeliverySchema.index({ status: 1, nextAttemptAt: 1 });

export const WebhookDelivery = mongoose.model('WebhookDelivery', webhookDeliverySchema);
