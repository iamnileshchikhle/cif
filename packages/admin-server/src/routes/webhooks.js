import { Router } from 'express';
import { WhatsAppProvider, SmsProvider, TelegramProvider } from 'cif';
import { Credential } from '../models/Credential.js';
import { Message } from '../models/Message.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { requireAuth, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { buildProviderOptions } from '../lib/providerOptions.js';
import { dispatchEvent, serializeMessage } from '../lib/outboundWebhooks.js';
import { notifyWebhookError } from '../lib/notifications.js';
import { recordInbound } from '../lib/conversations.js';
import { handleFlowEvent } from '../lib/flowEngine.js';

// Providers can deliver status events out of order — a late 'delivered'
// must not downgrade a message that's already been 'read'.
const STATUS_RANK = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

function isProgression(current, incoming) {
  if (current === 'failed') return false;
  return (STATUS_RANK[incoming] ?? -1) > (STATUS_RANK[current] ?? -1);
}

// Each provider posts a different payload shape; each normalizes it to
// { messages, statuses }. Email is absent on purpose — SMTP has no webhook.
const WEBHOOK_PARSERS = {
  whatsapp: (body) => WhatsAppProvider.parseWebhookEvent(body),
  sms: (body) => SmsProvider.parseWebhookEvent(body),
  telegram: (body) => TelegramProvider.parseWebhookEvent(body)
};

/* ------------------------------------------------------------------ *
 * Public receiver — called by the provider, never by a logged-in user.
 * Mounted at /webhooks/:credentialId, outside the authenticated API.
 * ------------------------------------------------------------------ */
export const webhookReceiverRouter = Router();

// Meta's subscription handshake: echo hub.challenge iff the verify token matches.
webhookReceiverRouter.get(
  '/:credentialId',
  asyncHandler(async (req, res) => {
    const credential = await Credential.findById(req.params.credentialId).populate('providerId').catch(() => null);
    if (!credential) {
      return res.status(404).send('Not found');
    }

    const options = buildProviderOptions(credential, credential.providerId.type);
    const provider = new WhatsAppProvider(options);

    const challenge = provider.verifyWebhook({
      mode: req.query['hub.mode'],
      token: req.query['hub.verify_token'],
      challenge: req.query['hub.challenge']
    });

    if (challenge === null) {
      return res.status(403).send('Verification failed');
    }

    res.status(200).send(String(challenge));
  })
);

webhookReceiverRouter.post(
  '/:credentialId',
  asyncHandler(async (req, res) => {
    const credential = await Credential.findById(req.params.credentialId).populate('providerId').catch(() => null);
    if (!credential) {
      return res.status(404).json({ error: 'Not found' });
    }

    const providerType = credential.providerId.type;
    const organizationId = credential.organizationId;

    // Always record the raw payload first — even if nothing below matches,
    // the event is never lost and can be inspected or replayed.
    const event = await WebhookEvent.create({
      organizationId,
      credentialId: credential.id,
      providerType,
      rawPayload: req.body ?? {},
      eventType: 'unknown'
    });

    const parse = WEBHOOK_PARSERS[providerType];
    if (!parse) {
      // Email (SMTP) has no webhook mechanism — nothing to parse, but the
      // raw event is still stored above.
      return res.status(200).json({ received: true, parsed: false });
    }

    let messages;
    let statuses;
    try {
      ({ messages, statuses } = parse(req.body ?? {}));
    } catch (parseError) {
      // A payload we can't read means replies and receipts are being dropped
      // on the floor. The raw event is already stored, so record why it went
      // nowhere and tell someone — a provider retry won't fix our parser.
      event.processingError = parseError.message;
      await event.save();

      notifyWebhookError({
        organizationId,
        throttleKey: `inbound-parse:${credential.id}`,
        subject: `[CIF] Could not process an incoming ${providerType} webhook`,
        lines: [
          `A ${providerType} webhook arrived that CIF could not read, so any replies or delivery receipts inside it were not recorded.`,
          '',
          `Credential: ${credential.providerId.name}`,
          `Error:      ${parseError.message}`,
          '',
          'The raw payload is stored under Webhooks -> Incoming in CIF.',
          '',
          'Further errors on this credential are grouped into one alert for the next 30 minutes.'
        ]
      });

      return res.status(200).json({ received: true, parsed: false });
    }

    for (const status of statuses) {
      const message = await Message.findOne({ providerMessageId: status.id, organizationId });
      if (!message) continue;

      if (isProgression(message.status, status.status)) {
        message.status = status.status;
      }
      message.events.push({
        status: status.status,
        detail: { source: 'webhook' },
        occurredAt: status.timestamp ? new Date(Number(status.timestamp) * 1000) : new Date()
      });
      await message.save();

      // Push it on to whoever subscribed. Fire-and-forget: a partner's broken
      // endpoint must not make us return an error to the provider, which would
      // only make the provider redeliver an event we already stored.
      dispatchEvent({ organizationId, eventType: 'message.status', data: serializeMessage(message) });
      handleFlowEvent({ organizationId, triggerType: 'message.status', message });

      event.eventType = 'status';
      event.messageId = message.id;
      event.matched = true;
    }

    for (const inbound of messages) {
      const created = await Message.create({
        organizationId,
        providerId: credential.providerId.id,
        credentialId: credential.id,
        providerType,
        direction: 'inbound',
        fromAddress: inbound.from,
        type: inbound.type ?? 'text',
        payload: inbound,
        status: 'delivered',
        providerMessageId: inbound.id,
        events: [{ status: 'delivered', detail: { source: 'webhook' } }]
      });

      // Opens the thread in the Inbox, or bumps it and its unread count.
      const conversation = await recordInbound(created);

      dispatchEvent({ organizationId, eventType: 'message.inbound', data: serializeMessage(created) });
      handleFlowEvent({ organizationId, triggerType: 'message.inbound', message: created, conversation });

      event.eventType = 'message';
      event.messageId = created.id;
      event.matched = true;
    }

    await event.save();

    // Always 200 — a provider that gets an error will retry, and these
    // events are already durably stored.
    res.status(200).json({ received: true, parsed: true });
  })
);

/* ------------------------------------------------------------------ *
 * Admin views — authenticated, org-scoped.
 * ------------------------------------------------------------------ */
export const webhooksRouter = Router();

webhooksRouter.use(requireOrg);

webhooksRouter.get(
  '/config',
  requireAuth,
  asyncHandler(async (req, res) => {
    const credentials = await Credential.find({ organizationId: req.session.organizationId }).populate('providerId');
    const base = process.env.PUBLIC_WEBHOOK_BASE_URL || `${req.protocol}://${req.get('host')}`;

    res.json(
      credentials.map((credential) => ({
        credentialId: credential.id,
        label: credential.providerId.name,
        providerType: credential.providerId.type,
        callbackUrl: `${base}/webhooks/${credential.id}`,
        hasVerifyToken: credential.secrets.has('verifyToken')
      }))
    );
  })
);

webhooksRouter.get(
  '/events',
  requireAuth,
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 25, 100);
    const skip = Number(req.query.skip) || 0;

    const query = { organizationId: req.session.organizationId };
    if (req.query.eventType) query.eventType = req.query.eventType;

    const [events, total] = await Promise.all([
      WebhookEvent.find(query).sort({ receivedAt: -1 }).skip(skip).limit(limit),
      WebhookEvent.countDocuments(query)
    ]);

    res.json({ events, total, limit, skip });
  })
);
