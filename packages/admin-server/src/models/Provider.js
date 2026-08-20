import mongoose from 'mongoose';
import { ALL_PROVIDER_TYPES } from 'cif';

const providerSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
    type: { type: String, required: true, enum: ALL_PROVIDER_TYPES },
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

providerSchema.index({ organizationId: 1, type: 1, name: 1 }, { unique: true });

export const Provider = mongoose.model('Provider', providerSchema);
