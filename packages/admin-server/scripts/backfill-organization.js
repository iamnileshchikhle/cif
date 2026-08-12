import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDb } from '../src/db.js';
import { Organization } from '../src/models/Organization.js';
import { User } from '../src/models/User.js';
import { Provider } from '../src/models/Provider.js';
import { Credential } from '../src/models/Credential.js';
import { Template } from '../src/models/Template.js';
import { Plan } from '../src/models/Plan.js';

const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';

await connectDb(mongoUri);

// Grandfathered onto Enterprise (unrestricted) — this data already existed
// before plans/entitlements did, so it shouldn't suddenly get 402'd.
const enterprisePlan = await Plan.findOne({ key: 'enterprise' });
if (!enterprisePlan) {
  console.error('No "enterprise" plan found — run "npm run seed-plans" first.');
  process.exit(1);
}

const defaultOrg = await Organization.findOneAndUpdate(
  { name: 'Default Organization' },
  { name: 'Default Organization', planId: enterprisePlan.id, subscriptionStatus: 'active' },
  { upsert: true, new: true }
);

const results = await Promise.all([
  User.updateMany({ organizationId: { $exists: false }, isPlatformSuperadmin: { $ne: true } }, { organizationId: defaultOrg.id }),
  Provider.updateMany({ organizationId: { $exists: false } }, { organizationId: defaultOrg.id }),
  Credential.updateMany({ organizationId: { $exists: false } }, { organizationId: defaultOrg.id }),
  Template.updateMany({ organizationId: { $exists: false } }, { organizationId: defaultOrg.id })
]);

const [users, providers, credentials, templates] = results;

console.log(`Default Organization: ${defaultOrg.id}`);
console.log(`  users backfilled:       ${users.modifiedCount}`);
console.log(`  providers backfilled:   ${providers.modifiedCount}`);
console.log(`  credentials backfilled: ${credentials.modifiedCount}`);
console.log(`  templates backfilled:   ${templates.modifiedCount}`);

await mongoose.disconnect();
