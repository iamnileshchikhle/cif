import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDb } from '../src/db.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { User } from '../src/models/User.js';
import { Provider } from '../src/models/Provider.js';
import { Credential } from '../src/models/Credential.js';
import { Template } from '../src/models/Template.js';
import { Conversation } from '../src/models/Conversation.js';
import { Connection } from '../src/models/Connection.js';
import { Flow } from '../src/models/Flow.js';
import { FlowRun } from '../src/models/FlowRun.js';
import { WebhookEndpoint } from '../src/models/WebhookEndpoint.js';
import { WebhookDelivery } from '../src/models/WebhookDelivery.js';

// Mongoose's default autoIndex only *adds* indexes missing from the schema —
// it never drops ones that no longer match (e.g. after a unique index's
// field set changes, like providers/templates gaining organizationId this
// session). The stale index keeps silently enforcing the old, wrong
// constraint. syncIndexes() reconciles properly: drops what shouldn't be
// there, creates what's missing. Run this after any index change.
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';

await connectDb(mongoUri);

for (const Model of [Organization, Plan, User, Provider, Credential, Template, Conversation, Connection, Flow, FlowRun, WebhookEndpoint, WebhookDelivery]) {
  const dropped = await Model.syncIndexes();
  console.log(`${Model.modelName}: synced (dropped ${dropped.length ? dropped.join(', ') : 'nothing'})`);
}

await mongoose.disconnect();
