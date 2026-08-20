import { Router } from 'express';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { Credential } from '../models/Credential.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireMessageQuota } from '../lib/entitlements.js';
import { sendMessage } from '../lib/sendMessage.js';
import { isWindowOpen, windowExpiresAt } from '../lib/conversations.js';

export const conversationsRouter = Router();

conversationsRouter.use(requireOrg);

function serialize(conversation) {
  const open = isWindowOpen(conversation);

  return {
    id: conversation.id,
    credentialId: conversation.credentialId,
    providerType: conversation.providerType,
    contact: conversation.contact,
    contactName: conversation.contactName ?? '',
    lastMessageAt: conversation.lastMessageAt,
    lastMessagePreview: conversation.lastMessagePreview,
    lastDirection: conversation.lastDirection,
    lastInboundAt: conversation.lastInboundAt ?? null,
    unreadCount: conversation.unreadCount,

    // Computed per request rather than stored — it goes stale by the second,
    // and the client needs to know before it lets someone type a reply.
    windowOpen: open,
    windowExpiresAt: windowExpiresAt(conversation)
  };
}

function findForOrg(req) {
  return Conversation.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
}

conversationsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    const query = { organizationId: req.session.organizationId };

    if (req.query.providerType) query.providerType = req.query.providerType;
    if (req.query.unread === 'true') query.unreadCount = { $gt: 0 };
    if (req.query.search) {
      const pattern = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ contact: pattern }, { contactName: pattern }, { lastMessagePreview: pattern }];
    }

    const [conversations, unreadTotal] = await Promise.all([
      Conversation.find(query).sort({ lastMessageAt: -1 }).limit(limit),
      Conversation.countDocuments({ organizationId: req.session.organizationId, unreadCount: { $gt: 0 } })
    ]);

    res.json({ conversations: conversations.map(serialize), unreadTotal });
  })
);

conversationsRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const conversation = await findForOrg(req);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
    res.json(serialize(conversation));
  })
);

conversationsRouter.get(
  '/:id/messages',
  requireAuth,
  asyncHandler(async (req, res) => {
    const conversation = await findForOrg(req);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const before = req.query.before ? new Date(req.query.before) : null;

    // Both directions of the thread: what they sent us and what we sent them.
    const query = {
      organizationId: req.session.organizationId,
      credentialId: conversation.credentialId,
      $or: [{ fromAddress: conversation.contact }, { toAddress: conversation.contact }]
    };
    if (before) query.createdAt = { $lt: before };

    // Newest-first for the limit, then flipped — a thread reads oldest at the
    // top, but "the latest 50" is what you want when it's long.
    const newestFirst = await Message.find(query).sort({ createdAt: -1 }).limit(limit);

    res.json({
      messages: newestFirst.reverse(),
      hasMore: newestFirst.length === limit
    });
  })
);

conversationsRouter.post(
  '/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const conversation = await findForOrg(req);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    conversation.unreadCount = 0;
    conversation.lastReadAt = new Date();
    await conversation.save();

    res.json(serialize(conversation));
  })
);

conversationsRouter.post(
  '/:id/reply',
  requireRole('admin'),
  requireMessageQuota,
  asyncHandler(async (req, res) => {
    const conversation = await findForOrg(req);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    const { type = 'text' } = req.body ?? {};

    // Refuse a free-form WhatsApp reply outside the 24-hour window rather than
    // letting the agent write it and watch it bounce. 409: the request is
    // fine, the conversation's state is what makes it impossible.
    if (type !== 'template' && !isWindowOpen(conversation)) {
      return res.status(409).json({
        error:
          'This WhatsApp conversation has been quiet for more than 24 hours, so Meta will only deliver an approved template. Pick one to reopen the conversation.',
        windowOpen: false
      });
    }

    // The credential and recipient come from the thread, not the request —
    // a reply goes back down the line it arrived on, by construction.
    try {
      const message = await sendMessage({
        organizationId: req.session.organizationId,
        userId: req.session.userId,
        body: { ...req.body, type, credentialId: conversation.credentialId, to: conversation.contact }
      });
      res.status(201).json(message);
    } catch (error) {
      if (error.name !== 'SendError') throw error;
      res.status(error.status).json({ error: error.message, ...(error.record ? { message: error.record } : {}) });
    }
  })
);
