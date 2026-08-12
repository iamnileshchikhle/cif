import mongoose from 'mongoose';

const credentialSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },

    // Field shape varies per provider type — see cif's PROVIDER_CREDENTIAL_FIELDS.
    // secrets are encrypted (see lib/crypto.js) before being stored here;
    // config holds the plain, non-secret fields (host, phone number id, etc).
    secrets: { type: Map, of: String, default: {} },
    secretPreviews: { type: Map, of: String, default: {} },
    config: { type: mongoose.Schema.Types.Mixed, default: {} },

    lastTestedAt: { type: Date },
    lastTestStatus: { type: String, enum: ['verified', 'failed'] },
    lastTestDetail: { type: mongoose.Schema.Types.Mixed }
  },
  { timestamps: true }
);

export const Credential = mongoose.model('Credential', credentialSchema);
