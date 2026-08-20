import { TEMPLATE_PROVIDER_TYPES } from 'cif';
import { Organization } from '../models/Organization.js';
import { User } from '../models/User.js';
import { Message } from '../models/Message.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

// 402 Payment Required is the correct status here — the request is
// well-formed and authenticated, it's the organization's plan that's short.
export function requireProviderEntitlement() {
  return asyncHandler(async (req, res, next) => {
    const providerType = req.body?.providerType || 'whatsapp';

    // An unrecognized provider type is a bad request (400), not a plan
    // shortfall (402) — let the route's own validation produce that error.
    if (!TEMPLATE_PROVIDER_TYPES.includes(providerType)) {
      return next();
    }

    const organization = await Organization.findById(req.session.organizationId).populate('planId');
    if (!organization?.planId) {
      return res.status(402).json({ error: 'This organization has no active plan yet — choose a plan before configuring providers.' });
    }

    if (!organization.planId.allowedProviderTypes.includes(providerType)) {
      return res
        .status(402)
        .json({ error: `Your ${organization.planId.name} plan doesn't include ${providerType}. Upgrade to add this channel.` });
    }

    req.organization = organization;
    next();
  });
}

// Makes suspension real rather than a status label: a canceled organization
// keeps read access to its own data (so it can see what it had and settle up)
// but is blocked from any write. Superadmins bypass this — they need to
// operate on suspended orgs to unsuspend them.
export const blockIfSuspended = asyncHandler(async (req, res, next) => {
  // Runs ahead of each router's own auth guards, so it must not assume a
  // session exists — let requireAuth/requireOrg produce those errors, and
  // never call findById(undefined), which Mongoose does not treat as "no match".
  if (!req.session?.userId || !req.session.organizationId) return next();
  if (req.session.isPlatformSuperadmin) return next();
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const organization = await Organization.findById(req.session.organizationId).select('subscriptionStatus');
  if (organization?.subscriptionStatus === 'canceled') {
    return res.status(403).json({
      error: 'This organization is suspended. Existing data is still readable, but changes are blocked — contact support to reactivate.'
    });
  }

  next();
});

// Enforces the plan's monthly send allowance. Counts outbound messages in the
// current calendar month — blocked/failed attempts included, since they still
// consumed an attempt against the provider.
//
// Split from the middleware so flows can enforce the same allowance: an
// automation that sent without counting would be a hole in the plan limits.
export async function checkMessageQuota(organizationId) {
  const organization = await Organization.findById(organizationId).populate('planId');
  if (!organization?.planId) {
    return { allowed: false, error: 'This organization has no active plan yet — choose a plan before sending.' };
  }

  const limit = organization.planId.maxMessagesPerMonth;
  if (limit === null || limit === undefined) {
    return { allowed: true, organization };
  }

  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const used = await Message.countDocuments({
    organizationId: organization.id,
    direction: 'outbound',
    createdAt: { $gte: monthStart }
  });

  if (used >= limit) {
    return {
      allowed: false,
      organization,
      usage: { used, limit },
      error: `Your ${organization.planId.name} plan includes ${limit.toLocaleString()} messages per month and you've used ${used.toLocaleString()}. Upgrade to send more.`
    };
  }

  return { allowed: true, organization };
}

export const requireMessageQuota = asyncHandler(async (req, res, next) => {
  const result = await checkMessageQuota(req.session.organizationId);

  if (!result.allowed) {
    return res.status(402).json({ error: result.error, ...(result.usage ? { usage: result.usage } : {}) });
  }

  req.organization = result.organization;
  next();
});

export const requireUserSeatAvailable = asyncHandler(async (req, res, next) => {
  const organization = await Organization.findById(req.session.organizationId).populate('planId');
  if (!organization?.planId) {
    return res.status(402).json({ error: 'This organization has no active plan yet — choose a plan before adding users.' });
  }

  if (organization.planId.maxUsers !== null) {
    const currentCount = await User.countDocuments({ organizationId: organization.id });
    if (currentCount >= organization.planId.maxUsers) {
      return res
        .status(402)
        .json({ error: `Your ${organization.planId.name} plan is limited to ${organization.planId.maxUsers} users. Upgrade to add more.` });
    }
  }

  req.organization = organization;
  next();
});
