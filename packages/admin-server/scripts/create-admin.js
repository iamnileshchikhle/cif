import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

const email = readArg('--email') || process.env.ADMIN_EMAIL;
const password = readArg('--password') || process.env.ADMIN_PASSWORD;
const orgName = readArg('--org') || process.env.ADMIN_ORG;
const planKey = readArg('--plan') || process.env.ADMIN_PLAN || 'demo';
const superadmin = hasFlag('--superadmin');
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';

if (!email || !password) {
  console.error('Usage: npm run create-admin -- --email you@example.com --password "at-least-8-chars" [--org "Org Name"] [--plan demo] [--superadmin]');
  console.error('(or set ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_ORG / ADMIN_PLAN in the environment)');
  process.exit(1);
}

if (password.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}

await connectDb(mongoUri);

const passwordHash = await bcrypt.hash(password, 10);
const normalizedEmail = email.toLowerCase().trim();

let organizationId;
if (superadmin) {
  if (orgName) {
    console.error('--superadmin accounts operate across all organizations and should not be given --org.');
    process.exit(1);
  }
} else {
  const resolvedOrgName = orgName || `${normalizedEmail.split('@')[0]}'s Organization`;
  let organization = await Organization.findOne({ name: resolvedOrgName });

  if (!organization) {
    const plan = await Plan.findOne({ key: planKey });
    if (!plan) {
      console.error(`Unknown plan "${planKey}" — run "npm run seed-plans" first.`);
      process.exit(1);
    }
    organization = await Organization.create({
      name: resolvedOrgName,
      planId: plan.id,
      subscriptionStatus: planKey === 'demo' ? 'trialing' : 'active',
      trialEndsAt: planKey === 'demo' ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) : undefined
    });
  }

  organizationId = organization.id;
}

const user = await User.findOneAndUpdate(
  { email: normalizedEmail },
  { email: normalizedEmail, passwordHash, role: 'admin', organizationId, isPlatformSuperadmin: superadmin },
  { upsert: true, new: true }
);

console.log(
  superadmin
    ? `Platform superadmin ready: ${user.email} (${user._id})`
    : `Admin user ready: ${user.email} (${user._id}), organization: ${organizationId}`
);

await mongoose.disconnect();
