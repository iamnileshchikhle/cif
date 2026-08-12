import mongoose from 'mongoose';

const apiKeySchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    label: { type: String, required: true, trim: true },

    // Only the hash is stored — the full key is shown once, at creation, and
    // is unrecoverable afterwards. SHA-256 rather than bcrypt: these are
    // high-entropy random secrets (so no brute-force concern) and this is
    // checked on every API request, where bcrypt's cost would be a problem.
    keyHash: { type: String, required: true, unique: true, index: true },
    keyPreview: { type: String, required: true },

    lastUsedAt: { type: Date },
    revokedAt: { type: Date }
  },
  { timestamps: true }
);

export const ApiKey = mongoose.model('ApiKey', apiKeySchema);
