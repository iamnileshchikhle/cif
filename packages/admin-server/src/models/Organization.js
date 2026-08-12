import mongoose from 'mongoose';

const organizationSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan' },
    subscriptionStatus: { type: String, enum: ['trialing', 'active', 'past_due', 'canceled'], default: 'trialing' },
    trialEndsAt: { type: Date },
    currentPeriodEnd: { type: Date },
    paymentProviderCustomerId: { type: String }
  },
  { timestamps: true }
);

export const Organization = mongoose.model('Organization', organizationSchema);
