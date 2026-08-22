import { Router } from 'express';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { Credential } from '../models/Credential.js';
import { User } from '../models/User.js';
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
    status: conversation.status,
    priority: conversation.priority,
    tags: conversation.tags ?? [],
    assignedToUserId: conversation.assignedToUserId ?? null,
    notes: conversation.notes ?? [],
    firstContactAt: conversation.createdAt,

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
    if (req.query.status) query.status = req.query.status;
    if (req.query.search) {
      const pattern = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ contact: pattern }, { contactName: pattern }, { lastMessagePreview: pattern }];
    }

    const [conversations, unreadTotal, openTotal, teammates] = await Promise.all([
      Conversation.find(query).sort({ lastMessageAt: -1 }).limit(limit),
      Conversation.countDocuments({ organizationId: req.session.organizationId, unreadCount: { $gt: 0 } }),
      Conversation.countDocuments({ organizationId: req.session.organizationId, status: 'open' }),
      User.find({ organizationId: req.session.organizationId }).select('name email')
    ]);

    res.json({
      conversations: conversations.map(serialize),
      unreadTotal,
      openTotal,
      teammates: teammates.map((user) => ({ id: user.id, name: user.name || user.email }))
    });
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
    // An atomic update rather than load-modify-save. Marking a thread read is
    // the most concurrent write in the app — two panes, a poll and a click can
    // all fire it at once — and a read-then-save loses that race with a
    // version conflict, which surfaced as a 500 on opening a conversation.
    const conversation = await Conversation.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.session.organizationId },
      { $set: { unreadCount: 0, lastReadAt: new Date() } },
      { new: true }
    );

    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });
    res.json(serialize(conversation));
  })
);

/**
 * The handling side of a conversation: whether it still needs someone, who
 * owns it, how urgent, and how it's labelled. Separate from replying, because
 * closing a thread is a decision rather than a message.
 */
conversationsRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const conversation = await findForOrg(req);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    const { status, priority, assignedToUserId, tags } = req.body ?? {};

    if (status !== undefined) {
      if (!['open', 'closed'].includes(status)) return res.status(400).json({ error: 'status must be open or closed' });
      conversation.status = status;
      conversation.closedAt = status === 'closed' ? new Date() : undefined;
    }

    if (priority !== undefined) {
      if (!['low', 'medium', 'high'].includes(priority)) return res.status(400).json({ error: 'Unknown priority' });
      conversation.priority = priority;
    }

    if (assignedToUserId !== undefined) {
      if (assignedToUserId === null || assignedToUserId === '') {
        conversation.assignedToUserId = null;
      } else {
        // Assigning outside the organization would leak the thread to someone
        // who cannot see it, so the person has to be a teammate.
        const teammate = await User.findOne({ _id: assignedToUserId, organizationId: req.session.organizationId });
        if (!teammate) return res.status(400).json({ error: 'That person is not in this organization' });
        conversation.assignedToUserId = teammate._id;
      }
    }

    if (tags !== undefined) {
      if (!Array.isArray(tags)) return res.status(400).json({ error: 'tags must be an array' });
      conversation.tags = [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 20);
    }

    await conversation.save();
    res.json(serialize(conversation));
  })
);

/** An internal note. Never sent anywhere — it exists for the next teammate. */
conversationsRouter.post(
  '/:id/notes',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const conversation = await findForOrg(req);
    if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

    const body = String(req.body?.body ?? '').trim();
    if (!body) return res.status(400).json({ error: 'A note needs some text' });

    conversation.notes.push({
      body,
      authorId: req.session.userId,
      authorName: req.session.name || req.session.email
    });
    await conversation.save();

    res.status(201).json(serialize(conversation));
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
