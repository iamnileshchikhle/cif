import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDb } from '../src/db.js';
import { Plan } from '../src/models/Plan.js';

const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';

// Starter proposal from the design spec (§8.2) — placeholders, not confirmed
// pricing. allowedProviderTypes is an entitlement, independent of whether
// cif core actually has that provider built yet (today, only whatsapp does).
const PLANS = [
  { key: 'demo', name: 'Demo', order: 0, priceMonthlyCents: 0, allowedProviderTypes: ['whatsapp'], maxUsers: 1, maxMessagesPerMonth: 100 },
  {
    key: 'starter',
    name: 'Starter',
    order: 1,
    priceMonthlyCents: 2900,
    allowedProviderTypes: ['whatsapp'],
    maxUsers: 3,
    maxMessagesPerMonth: 5000
  },
  {
    key: 'growth',
    name: 'Growth',
    order: 2,
    priceMonthlyCents: 7900,
    allowedProviderTypes: ['whatsapp', 'sms', 'email'],
    maxUsers: 10,
    maxMessagesPerMonth: 25000
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    order: 3,
    priceMonthlyCents: null,
    allowedProviderTypes: ['whatsapp', 'sms', 'email', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: null
  }
];

await connectDb(mongoUri);

for (const plan of PLANS) {
  await Plan.findOneAndUpdate({ key: plan.key }, plan, { upsert: true, new: true });
  console.log(`Plan ready: ${plan.key}`);
}

await mongoose.disconnect();
