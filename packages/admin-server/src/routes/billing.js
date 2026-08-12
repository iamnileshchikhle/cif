import { Router } from 'express';
import { Organization } from '../models/Organization.js';
import { Plan } from '../models/Plan.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { recordAudit } from '../lib/audit.js';

export const billingRouter = Router();

billingRouter.use(requireOrg);

function serialize(organization) {
  return {
    organizationName: organization.name,
    subscriptionStatus: organization.subscriptionStatus,
    trialEndsAt: organization.trialEndsAt ?? null,
    plan: organization.planId
      ? {
          id: organization.planId.id,
          key: organization.planId.key,
          name: organization.planId.name,
          priceMonthlyCents: organization.planId.priceMonthlyCents,
          allowedProviderTypes: organization.planId.allowedProviderTypes,
          maxUsers: organization.planId.maxUsers,
          maxMessagesPerMonth: organization.planId.maxMessagesPerMonth
        }
      : null
  };
}

billingRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const organization = await Organization.findById(req.session.organizationId).populate('planId');
    res.json(serialize(organization));
  })
);

// No real payment provider wired up yet (see design spec §7/§8.3) — this
// switches the plan directly. Once a gateway exists, this becomes "start
// checkout" instead of an immediate switch.
billingRouter.patch(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { planKey } = req.body ?? {};
    if (!planKey) {
      return res.status(400).json({ error: 'planKey is required' });
    }

    const plan = await Plan.findOne({ key: planKey });
    if (!plan) {
      return res.status(400).json({ error: `Unknown plan: ${planKey}` });
    }

    const organization = await Organization.findByIdAndUpdate(
      req.session.organizationId,
      { planId: plan.id, subscriptionStatus: plan.key === 'demo' ? 'trialing' : 'active' },
      { new: true }
    ).populate('planId');

    recordAudit(req, { action: 'billing.plan_change', entityType: 'organization', entityId: organization.id, summary: `Changed plan to ${plan.name}` });
    res.json(serialize(organization));
  })
);
