import { Conversation } from '../models/Conversation.js';
import { summarizeMessage } from 'cif';

// WhatsApp only accepts free-form messages within 24 hours of the customer's
// last message. After that the only thing Meta will deliver is an approved
// template. Meta's rule, not ours — there is no setting that changes it.
export const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a free-form reply would actually be delivered right now.
 * Every other channel is always open; only WhatsApp has the window.
 */
export function isWindowOpen(conversation, now = Date.now()) {
  if (conversation.providerType !== 'whatsapp') return true;
  if (!conversation.lastInboundAt) return false;
  return now - new Date(conversation.lastInboundAt).getTime() < SESSION_WINDOW_MS;
}

export function windowExpiresAt(conversation) {
  if (conversation.providerType !== 'whatsapp' || !conversation.lastInboundAt) return null;
  return new Date(new Date(conversation.lastInboundAt).getTime() + SESSION_WINDOW_MS);
}

// Upserts rather than reads-then-writes so two messages arriving at once can't
// both decide the conversation doesn't exist yet and race on the unique index.
async function touch({ message, contact, increments }) {
  if (!contact) return null;

  return Conversation.findOneAndUpdate(
    { organizationId: message.organizationId, credentialId: message.credentialId, contact },
    {
      $set: {
        providerId: message.providerId,
        providerType: message.providerType,
        lastMessageAt: message.createdAt ?? new Date(),
        lastMessagePreview: summarizeMessage(message).slice(0, 200),
        lastDirection: message.direction,
        ...(message.direction === 'inbound' ? { lastInboundAt: message.createdAt ?? new Date() } : {})
      },
      ...(increments ? { $inc: increments } : {})
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

/** Called when a customer's message arrives. Bumps the thread and its unread count. */
export function recordInbound(message) {
  return touch({ message, contact: message.fromAddress, increments: { unreadCount: 1 } });
}

/** Called after we send. Never touches unread — we don't owe ourselves a reply. */
export function recordOutbound(message) {
  return touch({ message, contact: message.toAddress });
}
