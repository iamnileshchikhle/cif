import mongoose from 'mongoose';
import { TEMPLATE_PROVIDER_TYPES } from 'cif';

// Per the design spec: the status timeline is small and bounded, so it's
// embedded rather than a separate collection. Raw inbound webhooks — which
// are unbounded — stay separate.
const messageEventSchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    detail: { type: mongoose.Schema.Types.Mixed },
    occurredAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
    credentialId: { type: mongoose.Schema.Types.ObjectId, ref: 'Credential' },
    providerType: { type: String, required: true, enum: TEMPLATE_PROVIDER_TYPES },

    direction: { type: String, enum: ['outbound', 'inbound'], default: 'outbound' },
    toAddress: { type: String },
    fromAddress: { type: String },
    type: { type: String, required: true },

    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['queued', 'sent', 'delivered', 'read', 'failed', 'blocked'], default: 'queued' },

    // The provider's own id (Meta's wamid, Twilio's SID, …) — indexed because
    // it's the lookup key when a delivery webhook arrives later.
    providerMessageId: { type: String, index: true },
    error: { type: mongoose.Schema.Types.Mixed },
    events: { type: [messageEventSchema], default: [] },

    sentByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Set when an automation sent this rather than a person. Messages a flow
    // sent never trigger flows — that's the whole cycle guard.
    sentByFlowId: { type: mongoose.Schema.Types.ObjectId, ref: 'Flow', default: null }
  },
  { timestamps: true }
);

export const Message = mongoose.model('Message', messageSchema);
