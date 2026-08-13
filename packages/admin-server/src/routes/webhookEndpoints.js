import { Router } from 'express';
import { WebhookEndpoint, OUTBOUND_EVENT_TYPES, OUTBOUND_STATUSES } from '../models/WebhookEndpoint.js';
import { WebhookDelivery } from '../models/WebhookDelivery.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { encryptSecret, decryptSecret } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';
import { generateWebhookSecret, queueEvent, deliverOne, replayDelivery } from '../lib/outboundWebhooks.js';

export const webhookEndpointsRouter = Router();

webhookEndpointsRouter.use(requireOrg);

// The signing secret is never part of a list or update response — revealing it
// is its own audited request, so it doesn't leak into every poll of the page.
function serialize(endpoint) {
  return {
    id: endpoint.id,
    label: endpoint.label,
    url: endpoint.url,
    eventTypes: endpoint.eventTypes,
    statuses: endpoint.statuses,
    enabled: endpoint.enabled,
    consecutiveFailures: endpoint.consecutiveFailures,
    lastDeliveryAt: endpoint.lastDeliveryAt ?? null,
    lastStatus: endpoint.lastStatus ?? null,
    lastError: endpoint.lastError ?? null,
    autoDisabledAt: endpoint.autoDisabledAt ?? null,
    createdAt: endpoint.createdAt
  };
}

// A webhook URL is fetched by our server, so an unvalidated one is an SSRF
// hole as much as a typo. Require https, with an exception for localhost so a
// partner can develop against a tunnel or a local receiver.
function validateUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return 'url must be a valid absolute URL, e.g. https://crm.example.com/hooks/cif';
  }

  if (parsed.protocol === 'http:') {
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    return isLocal ? null : 'url must use https (http is only allowed for localhost during development)';
  }
  if (parsed.protocol !== 'https:') {
    return 'url must use https';
  }
  return null;
}

function validateSelection(eventTypes, statuses) {
  if (eventTypes !== undefined) {
    if (!Array.isArray(eventTypes) || eventTypes.length === 0) {
      return 'eventTypes must list at least one event';
    }
    const unknown = eventTypes.filter((type) => !OUTBOUND_EVENT_TYPES.includes(type));
    if (unknown.length > 0) return `Unknown event type: ${unknown.join(', ')}`;
  }

  if (statuses !== undefined) {
    if (!Array.isArray(statuses)) return 'statuses must be an array';
    const unknown = statuses.filter((status) => !OUTBOUND_STATUSES.includes(status));
    if (unknown.length > 0) return `Unknown status: ${unknown.join(', ')}`;
  }

  // Subscribing to status changes but to no statuses would register an endpoint
  // that silently never fires — reject it rather than let it look configured.
  if (eventTypes?.includes('message.status') && statuses?.length === 0) {
    return 'Subscribing to message.status needs at least one status';
  }
  return null;
}

function findForOrg(req) {
  return WebhookEndpoint.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
}

webhookEndpointsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const endpoints = await WebhookEndpoint.find({ organizationId: req.session.organizationId }).sort({ createdAt: -1 });
    res.json(endpoints.map(serialize));
  })
);

webhookEndpointsRouter.post(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { label, url, eventTypes, statuses } = req.body ?? {};

    if (!label?.trim()) return res.status(400).json({ error: 'label is required' });
    if (!url?.trim()) return res.status(400).json({ error: 'url is required' });

    const urlError = validateUrl(url.trim());
    if (urlError) return res.status(400).json({ error: urlError });

    const selectionError = validateSelection(eventTypes, statuses);
    if (selectionError) return res.status(400).json({ error: selectionError });

    const secret = generateWebhookSecret();

    const endpoint = await WebhookEndpoint.create({
      organizationId: req.session.organizationId,
      label: label.trim(),
      url: url.trim(),
      secretEncrypted: encryptSecret(secret),
      ...(eventTypes ? { eventTypes } : {}),
      ...(statuses ? { statuses } : {})
    });

    recordAudit(req, {
      action: 'webhookEndpoint.create',
      entityType: 'webhookEndpoint',
      entityId: endpoint.id,
      summary: `Registered outbound webhook "${endpoint.label}" -> ${endpoint.url}`
    });

    // Returned inline on create so setup is one step; retrievable later from
    // /:id/secret rather than being a show-once value.
    res.status(201).json({ ...serialize(endpoint), secret });
  })
);

webhookEndpointsRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const endpoint = await findForOrg(req);
    if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });

    const { label, url, eventTypes, statuses, enabled } = req.body ?? {};

    if (url !== undefined) {
      const urlError = validateUrl(String(url).trim());
      if (urlError) return res.status(400).json({ error: urlError });
      endpoint.url = String(url).trim();
    }

    const selectionError = validateSelection(
      eventTypes,
      statuses ?? (eventTypes?.includes('message.status') ? endpoint.statuses : undefined)
    );
    if (selectionError) return res.status(400).json({ error: selectionError });

    if (label !== undefined) endpoint.label = String(label).trim();
    if (eventTypes !== undefined) endpoint.eventTypes = eventTypes;
    if (statuses !== undefined) endpoint.statuses = statuses;

    if (enabled !== undefined) {
      // Turning an endpoint back on is the partner saying "it's fixed" — start
      // its failure streak over so it isn't auto-disabled again immediately.
      if (enabled && !endpoint.enabled) {
        endpoint.consecutiveFailures = 0;
        endpoint.autoDisabledAt = undefined;
        endpoint.lastError = undefined;
      }
      endpoint.enabled = Boolean(enabled);
    }

    await endpoint.save();

    recordAudit(req, {
      action: 'webhookEndpoint.update',
      entityType: 'webhookEndpoint',
      entityId: endpoint.id,
      summary: `Updated outbound webhook "${endpoint.label}"`
    });

    res.json(serialize(endpoint));
  })
);

webhookEndpointsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const endpoint = await findForOrg(req);
    if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });

    await endpoint.deleteOne();
    // Pending deliveries would have nowhere to go; drop them with the endpoint.
    await WebhookDelivery.deleteMany({ endpointId: endpoint.id });

    recordAudit(req, {
      action: 'webhookEndpoint.delete',
      entityType: 'webhookEndpoint',
      entityId: endpoint.id,
      summary: `Removed outbound webhook "${endpoint.label}"`
    });

    res.json({ ok: true });
  })
);

webhookEndpointsRouter.get(
  '/:id/secret',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const endpoint = await findForOrg(req);
    if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });

    recordAudit(req, {
      action: 'webhookEndpoint.reveal_secret',
      entityType: 'webhookEndpoint',
      entityId: endpoint.id,
      summary: `Revealed the signing secret for "${endpoint.label}"`
    });

    res.json({ secret: decryptSecret(endpoint.secretEncrypted) });
  })
);

webhookEndpointsRouter.post(
  '/:id/rotate-secret',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const endpoint = await findForOrg(req);
    if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });

    const secret = generateWebhookSecret();
    endpoint.secretEncrypted = encryptSecret(secret);
    await endpoint.save();

    recordAudit(req, {
      action: 'webhookEndpoint.rotate_secret',
      entityType: 'webhookEndpoint',
      entityId: endpoint.id,
      summary: `Rotated the signing secret for "${endpoint.label}"`
    });

    // The partner's old secret stops verifying the moment this returns, so say
    // so plainly rather than leaving them to discover it from failures.
    res.json({ secret, warning: 'Deployed receivers still using the old secret will reject events until you update them.' });
  })
);

webhookEndpointsRouter.post(
  '/:id/test',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const endpoint = await findForOrg(req);
    if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });
    if (!endpoint.enabled) return res.status(400).json({ error: 'This endpoint is disabled — enable it before sending a test.' });

    const [delivery] = await queueEvent({
      organizationId: req.session.organizationId,
      eventType: 'ping',
      data: { message: 'This is a test event from CIF.', sentBy: req.session.email },
      // A ping is a "does this URL work right now" check, so it goes to the one
      // endpoint under test and doesn't fan out by subscription.
      endpoints: [endpoint]
    });

    // Delivered inline rather than through the sweeper: the point of the button
    // is to show the partner the response, so they wait for it.
    const result = await deliverOne(delivery._id);

    res.json({
      status: result.status,
      responseStatus: result.responseStatus ?? null,
      error: result.error ?? null
    });
  })
);

webhookEndpointsRouter.get(
  '/:id/deliveries',
  requireAuth,
  asyncHandler(async (req, res) => {
    const endpoint = await findForOrg(req);
    if (!endpoint) return res.status(404).json({ error: 'Webhook endpoint not found' });

    const limit = Math.min(Number(req.query.limit) || 25, 100);
    const skip = Number(req.query.skip) || 0;

    const query = { endpointId: endpoint.id, organizationId: req.session.organizationId };
    const [deliveries, total] = await Promise.all([
      WebhookDelivery.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      WebhookDelivery.countDocuments(query)
    ]);

    res.json({ deliveries, total, limit, skip });
  })
);

webhookEndpointsRouter.post(
  '/deliveries/:id/replay',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const delivery = await WebhookDelivery.findOne({
      _id: req.params.id,
      organizationId: req.session.organizationId
    });
    if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

    await replayDelivery(delivery);

    recordAudit(req, {
      action: 'webhookDelivery.replay',
      entityType: 'webhookDelivery',
      entityId: delivery.id,
      summary: `Replayed a ${delivery.eventType} delivery`
    });

    res.json(delivery);
  })
);
