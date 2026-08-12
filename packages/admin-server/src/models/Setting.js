import mongoose from 'mongoose';

// One row per (organization, group) — general / appearance / notifications.
const settingSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
    group: { type: String, required: true, enum: ['general', 'appearance', 'notifications'] },
    value: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

settingSchema.index({ organizationId: 1, group: 1 }, { unique: true });

export const Setting = mongoose.model('Setting', settingSchema);
