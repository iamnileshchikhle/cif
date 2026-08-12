import { Router } from 'express';
import mongoose from 'mongoose';
import { Message } from '../models/Message.js';
import { Credential } from '../models/Credential.js';
import { Template } from '../models/Template.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { Organization } from '../models/Organization.js';
import { requireAuth, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const dashboardRouter = Router();

dashboardRouter.use(requireOrg);

const DELIVERED_STATUSES = ['sent', 'delivered', 'read'];

dashboardRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const organizationId = req.session.organizationId;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [statusCounts, monthlyOutbound, credentials, templateCount, recentMessages, recentEvents, organization] = await Promise.all([
      Message.aggregate([
        { $match: { organizationId: new mongoose.Types.ObjectId(organizationId), createdAt: { $gte: since } } },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      Message.countDocuments({ organizationId, direction: 'outbound', createdAt: { $gte: monthStart } }),
      Credential.find({ organizationId }).populate('providerId'),
      Template.countDocuments({ organizationId }),
      Message.find({ organizationId }).sort({ createdAt: -1 }).limit(8),
      WebhookEvent.find({ organizationId }).sort({ receivedAt: -1 }).limit(5),
      Organization.findById(organizationId).populate('planId')
    ]);

    const byStatus = Object.fromEntries(statusCounts.map((row) => [row._id, row.count]));
    const succeeded = DELIVERED_STATUSES.reduce((sum, status) => sum + (byStatus[status] ?? 0), 0);
    const failed = byStatus.failed ?? 0;
    const attempted = succeeded + failed;

    res.json({
      window: '24h',
      stats: {
        credentials: credentials.length,
        verifiedCredentials: credentials.filter((c) => c.lastTestStatus === 'verified').length,
        templates: templateCount,
        sent24h: succeeded,
        failed24h: failed,
        // null rather than 0% when nothing was attempted — "0% delivery" on a
        // quiet day reads as an outage that isn't happening.
        deliveryRate: attempted === 0 ? null : Math.round((succeeded / attempted) * 1000) / 10
      },
      usage: {
        messagesThisMonth: monthlyOutbound,
        messageLimit: organization?.planId?.maxMessagesPerMonth ?? null,
        planName: organization?.planId?.name ?? null,
        subscriptionStatus: organization?.subscriptionStatus ?? null,
        trialEndsAt: organization?.trialEndsAt ?? null
      },
      credentialHealth: credentials.map((credential) => ({
        id: credential.id,
        label: credential.providerId?.name ?? 'Unknown',
        providerType: credential.providerId?.type ?? 'unknown',
        lastTestStatus: credential.lastTestStatus ?? null,
        lastTestedAt: credential.lastTestedAt ?? null
      })),
      activity: [
        ...recentMessages.map((message) => ({
          kind: 'message',
          id: message.id,
          at: message.createdAt,
          status: message.status,
          direction: message.direction,
          providerType: message.providerType,
          address: message.toAddress || message.fromAddress || null
        })),
        ...recentEvents.map((event) => ({
          kind: 'webhook',
          id: event.id,
          at: event.receivedAt,
          status: event.eventType,
          providerType: event.providerType,
          matched: event.matched
        }))
      ]
        .sort((a, b) => new Date(b.at) - new Date(a.at))
        .slice(0, 10)
    });
  })
);
