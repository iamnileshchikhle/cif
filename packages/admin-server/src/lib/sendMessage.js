import { getMessageTypeFields, renderTemplateBody } from 'cif';
import { Message } from '../models/Message.js';
import { Credential } from '../models/Credential.js';
import { Template } from '../models/Template.js';
import { sendThroughPipeline } from './sendPipeline.js';
import { notifyMessageFailure } from './notifications.js';
import { dispatchEvent, serializeMessage } from './outboundWebhooks.js';
import { recordOutbound } from './conversations.js';
import { checkMessageQuota } from './entitlements.js';
import { handleFlowEvent } from './flowEngine.js';

// Everything that happens when this organization sends a message, in one
// place. Compose posts to /api/messages and the Inbox replies in a thread, but
// both must validate, record, retry, alert and emit identically — two copies
// of this would drift on the first change to either screen.

// Carries the HTTP status a route should use, so callers don't have to
// re-derive whether a failure was the caller's fault or the provider's.
//
// `record` is deliberately not called `message`: assigning that would overwrite
// Error.prototype.message and the reason would be lost.
export class SendError extends Error {
  constructor(reason, status, { record = null } = {}) {
    super(reason);
    this.name = 'SendError';
    this.status = status;
    this.record = record;
  }
}

// Translates a flat request body into the shape each provider's send() expects.
// `template` is the rendered stored template when the provider has no
// server-side template support.
export function buildOutboundMessage(providerType, messageType, body, template) {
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

/**
 * Validates and sends, recording the attempt either way.
 *
 * Resolves with the stored message on success. On a provider rejection it
 * throws a SendError carrying the message row, because the row is still
 * worth showing — it's what was attempted.
 */
export async function sendMessage({ organizationId, userId, body, sentByFlowId = null, enforceQuota = false }) {
  const { credentialId, type = 'text', to } = body ?? {};

  // Routes check the quota in middleware so they can answer 402 before doing
  // any work; callers without that middleware (flows) ask for it here.
  if (enforceQuota || sentByFlowId) {
    const quota = await checkMessageQuota(organizationId);
    if (!quota.allowed) throw new SendError(quota.error, 402);
  }

  if (!credentialId || !to) {
    throw new SendError('credentialId and to are required', 400);
  }

  const credential = await Credential.findOne({ _id: credentialId, organizationId }).populate('providerId');
  if (!credential) {
    throw new SendError('Credential not found', 404);
  }

  const providerType = credential.providerId.type;

  let capability;
  try {
    capability = getMessageTypeFields(providerType, type);
  } catch (error) {
    throw new SendError(error.message, 400);
  }

  // templateVariables is optional even when the type declares it — a template
  // with no placeholders needs none.
  const missing = capability.fields.filter(
    (field) => !['caption', 'filename', 'templateVariables'].includes(field) && !body[field]
  );
  if (missing.length > 0) {
    throw new SendError(`Missing required fields: ${missing.join(', ')}`, 400);
  }

  // Providers without server-side templates need the stored template resolved
  // and rendered here. WhatsApp doesn't — Meta holds the template and we just
  // send a reference to it by name.
  let template = null;
  if (type === 'template' && capability.rendersLocally) {
    template = await Template.findOne({ organizationId, providerType, name: body.templateName });

    if (!template) {
      throw new SendError(`No ${providerType} template named "${body.templateName}"`, 400);
    }
    if (!template.body?.trim()) {
      throw new SendError(`Template "${template.name}" has no body to send`, 400);
    }
  }

  const outbound = buildOutboundMessage(providerType, type, body, template);

  const message = await Message.create({
    organizationId,
    providerId: credential.providerId.id,
    credentialId: credential.id,
    providerType,
    direction: 'outbound',
    toAddress: to,
    type,
    payload: outbound,
    status: 'queued',
    events: [{ status: 'queued' }],
    sentByUserId: userId,
    sentByFlowId
  });

  try {
    const { result, failedAttempts } = await sendThroughPipeline({ credential, providerType, outbound });

    // Surface retried attempts on the timeline — a send that only worked on the
    // third try shouldn't look identical to one that worked first time.
    for (const attempt of failedAttempts) {
      message.events.push({
        status: 'retrying',
        detail: { attempt: attempt.attempt, message: attempt.message },
        occurredAt: attempt.at
      });
    }

    message.status = result.status === 'queued' ? 'sent' : result.status;
    message.providerMessageId = result.messageId ?? null;
    message.events.push({ status: message.status, detail: { messageId: result.messageId ?? null } });
    await message.save();

    await recordOutbound(message);
    return message;
  } catch (error) {
    message.status = 'failed';
    message.error = { message: error.message };
    message.events.push({ status: 'failed', detail: { message: error.message } });
    await message.save();

    // A failed reply still belongs in the thread — it's what the agent tried.
    await recordOutbound(message);

    notifyMessageFailure({ organizationId, message, error });
    dispatchEvent({ organizationId, eventType: 'message.failed', data: serializeMessage(message) });
    handleFlowEvent({ organizationId, triggerType: 'message.failed', message });

    // 502: the request was valid, the upstream provider rejected it.
    throw new SendError(error.message, 502, { record: message });
  }
}
