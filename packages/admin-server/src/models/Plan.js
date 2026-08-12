import mongoose from 'mongoose';
import { TEMPLATE_PROVIDER_TYPES } from 'cif';

const planSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    order: { type: Number, required: true, default: 0 },
    // null = custom / contact us (Enterprise)
    priceMonthlyCents: { type: Number, default: null },
    allowedProviderTypes: { type: [String], enum: TEMPLATE_PROVIDER_TYPES, default: [] },
    // null = unlimited
    maxUsers: { type: Number, default: null },
    maxMessagesPerMonth: { type: Number, default: null }
  },
  { timestamps: true }
);

export const Plan = mongoose.model('Plan', planSchema);
