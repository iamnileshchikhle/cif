import { Router } from 'express';
import { Message } from '../models/Message.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireMessageQuota } from '../lib/entitlements.js';
import { sendMessage } from '../lib/sendMessage.js';

export const messagesRouter = Router();

messagesRouter.use(requireOrg);

messagesRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { status, direction, providerType, search } = req.query;
    const limit = Math.min(Number(req.query.limit) || 25, 100);
    const skip = Number(req.query.skip) || 0;

    const query = { organizationId: req.session.organizationId };
    if (status) query.status = status;
    if (direction) query.direction = direction;
    if (providerType) query.providerType = providerType;
    if (search) {
      const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ toAddress: pattern }, { fromAddress: pattern }, { providerMessageId: pattern }];
    }

    const [messages, total] = await Promise.all([
      Message.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Message.countDocuments(query)
    ]);

    res.json({ messages, total, limit, skip });
  })
);

messagesRouter.post(
  '/',
  requireRole('admin'),
  requireMessageQuota,
  asyncHandler(async (req, res) => {
    try {
      const message = await sendMessage({
        organizationId: req.session.organizationId,
        userId: req.session.userId,
        body: req.body
      });
      res.status(201).json(message);
    } catch (error) {
      if (error.name !== 'SendError') throw error;
      // A provider rejection still returns the message row — it's what was
      // attempted, and the UI shows it on the timeline.
      res.status(error.status).json({ error: error.message, ...(error.record ? { message: error.record } : {}) });
    }
  })
);

messagesRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const message = await Message.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!message) {
      return res.status(404).json({ error: 'Message not found' });
    }
    res.json(message);
  })
);
