import mongoose from 'mongoose';

const credentialSchema = new mongoose.Schema(
  {
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },
    accessToken: { type: String, required: true },
    accessTokenLast4: { type: String, required: true },
    phoneNumberId: { type: String },
    verifyToken: { type: String },
    extra: { type: mongoose.Schema.Types.Mixed, default: {} },
    lastTestedAt: { type: Date },
    lastTestStatus: { type: String, enum: ['verified', 'failed'] },
    lastTestDetail: { type: mongoose.Schema.Types.Mixed }
  },
  { timestamps: true }
);

export const Credential = mongoose.model('Credential', credentialSchema);
