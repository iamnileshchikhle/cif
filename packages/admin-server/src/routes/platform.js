import { Router } from 'express';
import { Organization } from '../models/Organization.js';
import { Plan } from '../models/Plan.js';
import { User } from '../models/User.js';
import { Credential } from '../models/Credential.js';
import { Template } from '../models/Template.js';
import { requireSuperadmin } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const platformRouter = Router();

platformRouter.use(requireSuperadmin);

platformRouter.get(
  '/organizations',
  asyncHandler(async (req, res) => {
    const organizations = await Organization.find().populate('planId').sort({ createdAt: -1 });

    // Counts come from a grouped aggregate rather than a query per org —
    // otherwise this is N+1 across every organization on the platform.
    const [userCounts, credentialCounts, templateCounts] = await Promise.all([
      User.aggregate([{ $match: { organizationId: { $ne: null } } }, { $group: { _id: '$organizationId', count: { $sum: 1 } } }]),
      Credential.aggregate([{ $group: { _id: '$organizationId', count: { $sum: 1 } } }]),
      Template.aggregate([{ $group: { _id: '$organizationId', count: { $sum: 1 } } }])
    ]);

    const toMap = (rows) => new Map(rows.map((row) => [String(row._id), row.count]));
    const users = toMap(userCounts);
    const credentials = toMap(credentialCounts);
    const templates = toMap(templateCounts);

    res.json(
      organizations.map((organization) => ({
        id: organization.id,
        name: organization.name,
        plan: organization.planId ? { key: organization.planId.key, name: organization.planId.name } : null,
        subscriptionStatus: organization.subscriptionStatus,
        trialEndsAt: organization.trialEndsAt ?? null,
        createdAt: organization.createdAt,
        counts: {
          users: users.get(organization.id) ?? 0,
          credentials: credentials.get(organization.id) ?? 0,
          templates: templates.get(organization.id) ?? 0
        }
      }))
    );
  })
);

platformRouter.patch(
  '/organizations/:id',
  asyncHandler(async (req, res) => {
    const { subscriptionStatus, planKey } = req.body ?? {};
    const update = {};

    if (subscriptionStatus !== undefined) {
      if (!['trialing', 'active', 'past_due', 'canceled'].includes(subscriptionStatus)) {
        return res.status(400).json({ error: 'Invalid subscriptionStatus' });
      }
      update.subscriptionStatus = subscriptionStatus;
    }

    if (planKey !== undefined) {
      const plan = await Plan.findOne({ key: planKey });
      if (!plan) {
        return res.status(400).json({ error: `Unknown plan: ${planKey}` });
      }
      update.planId = plan.id;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'Nothing to update — pass subscriptionStatus and/or planKey' });
    }

    const organization = await Organization.findByIdAndUpdate(req.params.id, update, { new: true }).populate('planId');
    if (!organization) {
      return res.status(404).json({ error: 'Organization not found' });
    }

    res.json({
      id: organization.id,
      name: organization.name,
      plan: organization.planId ? { key: organization.planId.key, name: organization.planId.name } : null,
      subscriptionStatus: organization.subscriptionStatus
    });
  })
);
