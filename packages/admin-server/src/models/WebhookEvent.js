import mongoose from 'mongoose';
import { TEMPLATE_PROVIDER_TYPES } from 'cif';

// The raw inbound log — unbounded, so it stays its own collection rather
// than being embedded (unlike a message's small, bounded status timeline).
// Kept verbatim so a delivery that didn't line up can be replayed/debugged.
const webhookEventSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    credentialId: { type: mongoose.Schema.Types.ObjectId, ref: 'Credential' },
    providerType: { type: String, required: true, enum: TEMPLATE_PROVIDER_TYPES },

    eventType: { type: String, enum: ['message', 'status', 'unknown'], default: 'unknown' },
    rawPayload: { type: mongoose.Schema.Types.Mixed, default: {} },

    // Why this event went nowhere, when we couldn't read it at all. Stored
    // rather than only emailed, so the console can show it next to the payload.
    processingError: { type: String },

    // Set once we manage to tie this event back to a message we know about.
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
    matched: { type: Boolean, default: false },

    receivedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

export const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);
