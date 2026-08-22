import mongoose from 'mongoose';
import { ALL_PROVIDER_TYPES } from 'cif';

// A thread with one person on one line. Kept as its own collection rather than
// aggregated from messages on every request: the inbox list polls, and grouping
// a growing message log by counterpart on each poll gets expensive quickly.
// It also gives unread state and the 24-hour window somewhere to live.
const conversationSchema = new mongoose.Schema(
  {
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    credentialId: { type: mongoose.Schema.Types.ObjectId, ref: 'Credential', required: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
    providerType: { type: String, required: true, enum: ALL_PROVIDER_TYPES },

    // The other party: a phone number, a Telegram chat id, or an email address.
    // Which line they reached us on matters, so the same number on two
    // credentials is two conversations, not one.
    contact: { type: String, required: true, trim: true },
    contactName: { type: String, trim: true },

    lastMessageAt: { type: Date, default: Date.now },
    lastMessagePreview: { type: String, default: '' },
    lastDirection: { type: String, enum: ['inbound', 'outbound'], default: 'inbound' },

    // Drives WhatsApp's 24-hour rule. Stored rather than derived so the inbox
    // doesn't have to query the message log to know whether it can reply.
    lastInboundAt: { type: Date },

    unreadCount: { type: Number, default: 0 },
    lastReadAt: { type: Date },

    // Whether this still needs someone. Kept explicit rather than inferred
    // from unread: a thread can be read and still unresolved, and closing one
    // is a decision a person makes, not a side effect of scrolling past it.
    status: { type: String, enum: ['open', 'closed'], default: 'open', index: true },
    closedAt: { type: Date },

    assignedToUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    tags: { type: [String], default: [] },

    // Internal notes — visible to the team, never sent to the contact. Small
    // and bounded per conversation, so embedded rather than its own collection.
    notes: {
      type: [
        new mongoose.Schema(
          {
            body: { type: String, required: true, trim: true },
            authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            authorName: { type: String, default: '' },
            createdAt: { type: Date, default: Date.now }
          },
          { _id: true }
        )
      ],
      default: []
    }
  },
  { timestamps: true }
);

// One thread per contact per line, and the ordering the inbox list reads by.
conversationSchema.index({ organizationId: 1, credentialId: 1, contact: 1 }, { unique: true });
conversationSchema.index({ organizationId: 1, lastMessageAt: -1 });

export const Conversation = mongoose.model('Conversation', conversationSchema);
