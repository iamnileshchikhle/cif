import { FLOW_TRIGGERS, FLOW_ACTIONS, renderFlowText } from 'cif';
import { Flow } from '../models/Flow.js';
import { FlowRun } from '../models/FlowRun.js';
import { Conversation } from '../models/Conversation.js';
import { sendMessage } from './sendMessage.js';
import { isWindowOpen } from './conversations.js';
import { notifyWebhookError } from './notifications.js';

const HTTP_TIMEOUT_MS = 10_000;

// A flow that sends a message produces status events, which could trigger a
// flow that sends a message. Messages sent by a flow are marked, and marked
// messages never trigger anything — one hop, no cycles, no depth counter to
// get wrong.
function wasSentByAFlow(message) {
  return Boolean(message?.sentByFlowId);
}

/**
 * The shape conditions and message templates read from. Flat and small on
 * purpose: every field here appears in FLOW_FIELDS in the editor, so what a
 * user can pick and what actually exists are the same list.
 */
export function buildContext({ message, conversation }) {
  const text =
    typeof message.payload?.text === 'string'
      ? message.payload.text
      : (message.payload?.text?.body ?? message.payload?.caption ?? '');

  return {
    providerType: message.providerType,
    contact: message.direction === 'inbound' ? message.fromAddress : message.toAddress,
    message: {
      id: String(message._id ?? message.id ?? ''),
      text,
      type: message.type,
      status: message.status,
      direction: message.direction
    },
    conversation: {
      id: conversation ? String(conversation._id ?? conversation.id) : '',
      // "First message from this contact" — the common reason to send a
      // welcome rather than an answer.
      isNew: conversation ? conversation.unreadCount <= 1 && !conversation.lastReadAt : true,
      windowOpen: conversation ? isWindowOpen(conversation) : false
    }
  };
}

function readField(context, path) {
  return path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), context);
}

export function evaluateCondition(condition, context) {
  const raw = readField(context, condition.field);
  const actual = raw === undefined || raw === null ? '' : String(raw).toLowerCase();
  const expected = String(condition.value ?? '').toLowerCase();

  switch (condition.operator) {
    case 'equals':
      return actual === expected;
    case 'not_equals':
      return actual !== expected;
    case 'contains':
      return actual.includes(expected);
    case 'not_contains':
      return !actual.includes(expected);
    case 'starts_with':
      return actual.startsWith(expected);
    case 'is_empty':
      return actual.length === 0;
    case 'is_not_empty':
      return actual.length > 0;
    default:
      // An unknown operator must not silently pass — that would run actions
      // the user never authorised.
      return false;
  }
}

export function evaluateConditions(flow, context) {
  if (!flow.conditions?.length) return true;

  const results = flow.conditions.map((condition) => evaluateCondition(condition, context));
  return flow.conditionMatch === 'any' ? results.some(Boolean) : results.every(Boolean);
}

/** Whether the trigger's own settings (keywords, statuses) match this event. */
export function triggerMatches(flow, context) {
  const config = flow.trigger.config ?? {};

  if (flow.trigger.type === 'message.inbound') {
    const mode = config.match ?? 'any';
    if (mode === 'any') return true;

    const keywords = (config.keywords ?? []).map((word) => String(word).trim().toLowerCase()).filter(Boolean);
    if (keywords.length === 0) return false;

    const text = String(context.message.text ?? '').toLowerCase().trim();
    if (mode === 'equals') return keywords.includes(text);
    if (mode === 'starts_with') return keywords.some((word) => text.startsWith(word));
    return keywords.some((word) => text.includes(word));
  }

  if (flow.trigger.type === 'message.status') {
    const statuses = config.statuses ?? ['delivered'];
    return statuses.includes(context.message.status);
  }

  return true;
}

/* ------------------------------------------------------------------ actions */

async function runAction({ action, flow, context, conversation, organizationId, simulated }) {
  const definition = FLOW_ACTIONS[action.type];
  if (!definition) return { status: 'failed', detail: `Unknown action "${action.type}"` };

  const config = action.config ?? {};

  // WhatsApp will not deliver free-form text outside the 24-hour window, so
  // refuse rather than attempting a send that is certain to bounce.
  if (definition.requiresOpenWindow && conversation && !isWindowOpen(conversation)) {
    return {
      status: 'skipped',
      detail: 'The 24-hour WhatsApp window is closed — use an approved template to reply here.'
    };
  }

  if (simulated) {
    return { status: 'skipped', detail: 'Not performed — this was a test run.' };
  }

  switch (action.type) {
    case 'send.text': {
      const message = await sendMessage({
        organizationId,
        body: {
          credentialId: conversation.credentialId,
          to: conversation.contact,
          type: 'text',
          text: renderFlowText(config.text, context)
        },
        sentByFlowId: flow._id
      });
      return { status: 'ok', detail: `Sent to ${conversation.contact} (${message.status})` };
    }

    case 'send.template': {
      const message = await sendMessage({
        organizationId,
        body: {
          credentialId: conversation.credentialId,
          to: conversation.contact,
          type: 'template',
          templateName: config.templateName,
          templateVariables: (config.templateVariables ?? []).map((value) => renderFlowText(value, context))
        },
        sentByFlowId: flow._id
      });
      return { status: 'ok', detail: `Sent template "${config.templateName}" (${message.status})` };
    }

    case 'http.request': {
      const method = config.method === 'GET' ? 'GET' : 'POST';
      const response = await fetch(renderFlowText(config.url, context), {
        method,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'CIF-Flows/1.0' },
        body: method === 'POST' ? JSON.stringify({ flow: flow.name, ...context }) : undefined,
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
      });

      if (!response.ok) {
        return { status: 'failed', detail: `${config.url} responded ${response.status}` };
      }
      return { status: 'ok', detail: `${config.url} responded ${response.status}` };
    }

    case 'notify.email': {
      // Reuses the alert mailer, which sends over the organization's own email
      // credential and is gated by its notification settings.
      notifyWebhookError({
        organizationId,
        force: true,
        subject: renderFlowText(config.subject, context),
        lines: [renderFlowText(config.body, context), '', `Sent by the "${flow.name}" flow in CIF.`]
      });
      return { status: 'ok', detail: `Queued an email to ${config.to}` };
    }

    default:
      return { status: 'failed', detail: `Unhandled action "${action.type}"` };
  }
}

/* ---------------------------------------------------------------- execution */

/**
 * Evaluates one flow against one event and records what happened.
 *
 * Runs are recorded for every flow whose trigger matched, including the ones
 * that then decided not to act — a skip with a reason is the answer to "why
 * didn't my automation fire", and it's only useful if it's written down.
 */
export async function runFlow({ flow, context, conversation, message, simulated = false }) {
  const run = {
    organizationId: flow.organizationId,
    flowId: flow._id,
    triggerType: flow.trigger.type,
    contact: context.contact ?? '',
    messageId: message?._id,
    context,
    simulated,
    steps: []
  };

  if (!evaluateConditions(flow, context)) {
    return FlowRun.create({ ...run, status: 'skipped', skipReason: 'The conditions did not match this message.' });
  }

  if (flow.actions.length === 0) {
    return FlowRun.create({ ...run, status: 'skipped', skipReason: 'This flow has no actions yet.' });
  }

  let failed = false;
  for (const action of flow.actions) {
    try {
      const result = await runAction({
        action,
        flow,
        context,
        conversation,
        organizationId: flow.organizationId,
        simulated
      });
      run.steps.push({ action: action.type, ...result });
      if (result.status === 'failed') failed = true;
    } catch (error) {
      // One action failing stops the rest: later steps usually assume the
      // earlier ones happened.
      run.steps.push({ action: action.type, status: 'failed', detail: error.message });
      failed = true;
      break;
    }
  }

  const created = await FlowRun.create({ ...run, status: failed ? 'failed' : 'completed' });

  if (!simulated) {
    await Flow.updateOne(
      { _id: flow._id },
      { $inc: { runCount: 1 }, $set: { lastRunAt: new Date(), lastRunStatus: created.status } }
    );
  }

  return created;
}

/**
 * Entry point from the event sites. Fire-and-forget, like the outbound webhook
 * dispatcher: a broken flow must never turn a received message or a completed
 * send into a failed request.
 */
export function handleFlowEvent({ organizationId, triggerType, message, conversation }) {
  dispatchToFlows({ organizationId, triggerType, message, conversation }).catch((error) => {
    console.error(`flow dispatch failed for ${triggerType}:`, error.message);
  });
}

export async function dispatchToFlows({ organizationId, triggerType, message, conversation }) {
  if (!FLOW_TRIGGERS[triggerType]) return [];
  if (wasSentByAFlow(message)) return [];

  const query = { organizationId, enabled: true, 'trigger.type': triggerType };
  const flows = await Flow.find(query);
  if (flows.length === 0) return [];

  const resolved =
    conversation ??
    (await Conversation.findOne({
      organizationId,
      credentialId: message.credentialId,
      contact: message.direction === 'inbound' ? message.fromAddress : message.toAddress
    }));

  const context = buildContext({ message, conversation: resolved });
  const runs = [];

  for (const flow of flows) {
    // Narrowing by channel or by line, when the flow asked for it.
    if (flow.providerType && flow.providerType !== message.providerType) continue;
    if (flow.credentialId && String(flow.credentialId) !== String(message.credentialId)) continue;

    // A trigger that doesn't match isn't worth a row — a keyword flow would
    // otherwise write a "skipped" for every unrelated message in the inbox.
    if (!triggerMatches(flow, context)) continue;

    runs.push(await runFlow({ flow, context, conversation: resolved, message }));
  }

  return runs;
}
