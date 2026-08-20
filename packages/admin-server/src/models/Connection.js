import mongoose from 'mongoose';
import { CONNECTOR_KEYS, CONNECTION_STATUSES } from 'cif';

// An authorized account on a platform. Distinct from Credential on purpose:
// a Connection is "we are allowed to act for this account", a Credential is
// "these are the settings for one thing we send through". One connection can
// produce several credentials — a Meta login with three Pages behind it.
const connectionSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    connector: { type: String, required: true, enum: CONNECTOR_KEYS },

    // Who we're connected as, in the platform's own terms.
    externalAccountId: { type: String, required: true },
    externalAccountName: { type: String, default: '' },

    accessTokenEncrypted: { type: String, required: true },
    refreshTokenEncrypted: { type: String },
    // Null means the platform issued a token with no stated expiry. Not the
    // same as "never expires" — it can still be revoked, which is why status
    // is checked rather than inferred from this.
    expiresAt: { type: Date, default: null },
    scopes: { type: [String], default: [] },

    status: { type: String, enum: CONNECTION_STATUSES, default: 'active' },
    statusDetail: { type: String, default: '' },
    lastCheckedAt: { type: Date },

    connectedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // A simulated connection for demonstrations. Carried through every
    // response so nothing in the UI can present a demo as a live integration.
    isDemo: { type: Boolean, default: false }
  },
  { timestamps: true }
);

// Reconnecting the same account replaces the old authorization rather than
// stacking up a second one with a fresher token.
connectionSchema.index({ organizationId: 1, connector: 1, externalAccountId: 1 }, { unique: true });

export const Connection = mongoose.model('Connection', connectionSchema);
