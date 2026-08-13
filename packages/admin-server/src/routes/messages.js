import { Router } from 'express';
import { getMessageTypeFields, renderTemplateBody } from 'cif';
import { Message } from '../models/Message.js';
import { Credential } from '../models/Credential.js';
import { Template } from '../models/Template.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { sendThroughPipeline } from '../lib/sendPipeline.js';
import { requireMessageQuota } from '../lib/entitlements.js';
import { notifyMessageFailure } from '../lib/notifications.js';
import { dispatchEvent, serializeMessage } from '../lib/outboundWebhooks.js';

export const messagesRouter = Router();

messagesRouter.use(requireOrg);

// Translates the Compose form's flat body into the shape each provider's
// send() actually expects. `template` is the rendered stored template when
// the provider has no server-side template support.
function buildOutboundMessage(providerType, messageType, body, template) {
  const base = { to: body.to, type: messageType };

  if (providerType === 'email') {
    if (messageType === 'template') {
      return {
        ...base,
        type: 'text', // EmailProvider only knows how to send a subject + body
        subject: body.subject || template.subject,
        text: renderTemplateBody(template.body, body.templateVariables)
      };
    }
    return { ...base, subject: body.subject, text: body.text };
  }

  if (providerType === 'sms' || providerType === 'telegram') {
    if (messageType === 'template') {
      return { ...base, type: 'text', text: renderTemplateBody(template.body, body.templateVariables) };
    }
    return { ...base, text: body.text };
  }

  // whatsapp
  if (messageType === 'text') {
    return { ...base, text: body.text };
  }

  if (messageType === 'template') {
    const variables = (body.templateVariables ?? []).filter((value) => value !== undefined && value !== '');
    return {
      ...base,
      template: {
        name: body.templateName,
        language: body.templateLanguage || 'en_US',
        components:
          variables.length > 0
            ? [{ type: 'body', parameters: variables.map((value) => ({ type: 'text', text: String(value) })) }]
            : undefined
      }
    };
  }

  // media types
  return { ...base, link: body.link, caption: body.caption, filename: body.filename };
}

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
    const { credentialId, type = 'text', to } = req.body ?? {};

    if (!credentialId || !to) {
      return res.status(400).json({ error: 'credentialId and to are required' });
    }

    const credential = await Credential.findOne({
      _id: credentialId,
      organizationId: req.session.organizationId
    }).populate('providerId');

    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }

    const providerType = credential.providerId.type;

    let requiredFields;
    try {
      requiredFields = getMessageTypeFields(providerType, type).fields;
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    // templateVariables is optional even when the type declares it — a
    // template with no placeholders needs none.
    const missing = requiredFields.filter(
      (field) => !['caption', 'filename', 'templateVariables'].includes(field) && !req.body[field]
    );
    if (missing.length > 0) {
      return res.status(400).json({ error: `Missing required fields: ${missing.join(', ')}` });
    }

    // Providers without server-side templates need the stored template
    // resolved and rendered here. WhatsApp doesn't — Meta holds the template
    // and we just send a reference to it by name.
    let template = null;
    if (type === 'template' && getMessageTypeFields(providerType, type).rendersLocally) {
      template = await Template.findOne({
        organizationId: req.session.organizationId,
        providerType,
        name: req.body.templateName
      });

      if (!template) {
        return res.status(400).json({ error: `No ${providerType} template named "${req.body.templateName}"` });
      }
      if (!template.body?.trim()) {
        return res.status(400).json({ error: `Template "${template.name}" has no body to send` });
      }
    }

    const outbound = buildOutboundMessage(providerType, type, req.body, template);

    const message = await Message.create({
      organizationId: req.session.organizationId,
      providerId: credential.providerId.id,
      credentialId: credential.id,
      providerType,
      direction: 'outbound',
      toAddress: to,
      type,
      payload: outbound,
      status: 'queued',
      events: [{ status: 'queued' }],
      sentByUserId: req.session.userId
    });

    try {
      const { result, failedAttempts } = await sendThroughPipeline({ credential, providerType, outbound });

      // Surface retried attempts on the timeline — a send that only worked on
      // the third try shouldn't look identical to one that worked first time.
      for (const attempt of failedAttempts) {
        message.events.push({ status: 'retrying', detail: { attempt: attempt.attempt, message: attempt.message }, occurredAt: attempt.at });
      }

      message.status = result.status === 'queued' ? 'sent' : result.status;
      message.providerMessageId = result.messageId ?? null;
      message.events.push({ status: message.status, detail: { messageId: result.messageId ?? null } });
      await message.save();

      res.status(201).json(message);
    } catch (error) {
      message.status = 'failed';
      message.error = { message: error.message };
      message.events.push({ status: 'failed', detail: { message: error.message } });
      await message.save();

      notifyMessageFailure({ organizationId: req.session.organizationId, message, error });
      dispatchEvent({
        organizationId: req.session.organizationId,
        eventType: 'message.failed',
        data: serializeMessage(message)
      });

      // 502: the request was valid, the upstream provider rejected it. The
      // message row is still returned so the UI can show what was attempted.
      res.status(502).json({ error: error.message, message });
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
