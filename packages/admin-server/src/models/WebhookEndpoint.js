import mongoose from 'mongoose';

// The event types an endpoint can subscribe to. Kept deliberately small and
// stable — a partner writes a switch on these strings, so adding is cheap but
// renaming breaks their integration.
export const OUTBOUND_EVENT_TYPES = ['message.inbound', 'message.status', 'message.failed'];

// Which status transitions a `message.status` subscription can ask for. A
// message walks queued -> sent -> delivered -> read, so subscribing to all of
// them is 3-4 outbound calls per message; most partners only want the outcome.
export const OUTBOUND_STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed'];

// How many consecutive failed deliveries before we stop trying an endpoint
// altogether. A partner whose server has been down for a day shouldn't have us
// hammering it forever — they re-enable it from the console once it's fixed.
export const AUTO_DISABLE_AFTER_FAILURES = 15;

// Where an organization wants CIF to push its events — the outbound half of
// the webhook story. The inbound half (providers calling us) is WebhookEvent.
const webhookEndpointSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    label: { type: String, required: true, trim: true },
    url: { type: String, required: true, trim: true },

    // HMAC signing key, encrypted at rest like any other secret. Unlike an API
    // key this is reversible on purpose: the partner needs the same value we
    // sign with, so they can verify, and can ask to see it again.
    secretEncrypted: { type: String, required: true },

    eventTypes: {
      type: [String],
      enum: OUTBOUND_EVENT_TYPES,
      default: () => [...OUTBOUND_EVENT_TYPES]
    },

    // Narrows `message.status` only. Defaults to the two outcomes a CRM acts
    // on; 'sent' and 'read' are opt-in because they roughly triple the volume.
    statuses: {
      type: [String],
      enum: OUTBOUND_STATUSES,
      default: () => ['delivered', 'failed']
    },

    enabled: { type: Boolean, default: true },

    // Health, so the console can show an endpoint going bad before the partner
    // notices missing events.
    consecutiveFailures: { type: Number, default: 0 },
    lastDeliveryAt: { type: Date },
    lastStatus: { type: String, enum: ['delivered', 'failed'], default: null },
    lastError: { type: String },
    autoDisabledAt: { type: Date }
  },
  { timestamps: true }
);

export const WebhookEndpoint = mongoose.model('WebhookEndpoint', webhookEndpointSchema);
