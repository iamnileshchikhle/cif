import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDb } from '../src/db.js';
import { Message } from '../src/models/Message.js';
import { Conversation } from '../src/models/Conversation.js';
import { recordInbound, recordOutbound } from '../src/lib/conversations.js';

// Conversations are maintained going forward by the send path and the webhook
// receiver, but anything that arrived before they existed has no thread. Without
// this, an install with months of history opens the Inbox to an empty list.
//
// Safe to re-run: every write is an upsert keyed on (org, credential, contact).
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';

await connectDb(mongoUri);
await Conversation.init();

// Oldest first, so each thread ends up carrying its genuinely latest message
// rather than whichever one happened to be processed last.
const cursor = Message.find({}).sort({ createdAt: 1 }).cursor();

let seen = 0;
let skipped = 0;

for await (const message of cursor) {
  seen += 1;

  // A message with no counterpart address can't be filed under anyone.
  const contact = message.direction === 'inbound' ? message.fromAddress : message.toAddress;
  if (!contact || !message.credentialId) {
    skipped += 1;
    continue;
  }

  if (message.direction === 'inbound') {
    await recordInbound(message);
  } else {
    await recordOutbound(message);
  }
}

// Unread counts are meaningless for history nobody was watching — an inbox
// claiming 400 unread on first open is noise, not information.
await Conversation.updateMany({}, { $set: { unreadCount: 0, lastReadAt: new Date() } });

const total = await Conversation.countDocuments({});
console.log(`Read ${seen} messages (${skipped} without a contact) into ${total} conversations, all marked read.`);

await mongoose.disconnect();
