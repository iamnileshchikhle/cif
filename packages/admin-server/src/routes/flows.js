import { Router } from 'express';
import { FLOW_TRIGGERS, FLOW_ACTIONS } from 'cif';
import { Flow } from '../models/Flow.js';
import { FlowRun } from '../models/FlowRun.js';
import { Conversation } from '../models/Conversation.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { recordAudit } from '../lib/audit.js';
import { buildContext, triggerMatches, evaluateConditions, runFlow } from '../lib/flowEngine.js';

export const flowsRouter = Router();

flowsRouter.use(requireOrg);

const EDITABLE = ['name', 'description', 'enabled', 'trigger', 'conditions', 'conditionMatch', 'actions', 'providerType', 'credentialId'];

function validate(body, { partial = false } = {}) {
  if (!partial || body.name !== undefined) {
    if (!body.name?.trim()) return 'name is required';
  }

  if (!partial || body.trigger !== undefined) {
    if (!body.trigger?.type || !FLOW_TRIGGERS[body.trigger.type]) {
      return `trigger.type must be one of: ${Object.keys(FLOW_TRIGGERS).join(', ')}`;
    }
  }

  if (body.actions !== undefined) {
    if (!Array.isArray(body.actions)) return 'actions must be an array';

    for (const action of body.actions) {
      const definition = FLOW_ACTIONS[action?.type];
      if (!definition) return `Unknown action "${action?.type}"`;

      // A required field left empty would fail at run time, in the background,
      // where nobody is looking — so it's rejected at save time instead.
      const missing = definition.config
        .filter((field) => field.required && !String(action.config?.[field.key] ?? '').trim())
        .map((field) => field.label);
      if (missing.length > 0) return `"${definition.label}" needs: ${missing.join(', ')}`;
    }
  }

  return null;
}

function pick(body) {
  return Object.fromEntries(Object.entries(body).filter(([key]) => EDITABLE.includes(key)));
}

flowsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const flows = await Flow.find({ organizationId: req.session.organizationId }).sort({ createdAt: -1 });
    res.json(flows);
  })
);

flowsRouter.get(
  '/runs',
  requireAuth,
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 25, 100);
    const query = { organizationId: req.session.organizationId };
    if (req.query.flowId) query.flowId = req.query.flowId;
    if (req.query.status) query.status = req.query.status;

    const [runs, total] = await Promise.all([
      FlowRun.find(query).sort({ createdAt: -1 }).limit(limit).populate('flowId', 'name'),
      FlowRun.countDocuments(query)
    ]);

    res.json({ runs, total });
  })
);

flowsRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const flow = await Flow.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!flow) return res.status(404).json({ error: 'Flow not found' });
    res.json(flow);
  })
);

flowsRouter.post(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const error = validate(req.body ?? {});
    if (error) return res.status(400).json({ error });

    const flow = await Flow.create({ ...pick(req.body), organizationId: req.session.organizationId });

    recordAudit(req, {
      action: 'flow.create',
      entityType: 'flow',
      entityId: flow.id,
      summary: `Created the "${flow.name}" flow`
    });

    res.status(201).json(flow);
  })
);

flowsRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const flow = await Flow.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!flow) return res.status(404).json({ error: 'Flow not found' });

    const error = validate(req.body ?? {}, { partial: true });
    if (error) return res.status(400).json({ error });

    Object.assign(flow, pick(req.body ?? {}));
    await flow.save();

    // Turning one on or off is the change worth being able to trace later.
    recordAudit(req, {
      action: 'flow.update',
      entityType: 'flow',
      entityId: flow.id,
      summary:
        req.body.enabled !== undefined
          ? `${req.body.enabled ? 'Enabled' : 'Disabled'} the "${flow.name}" flow`
          : `Edited the "${flow.name}" flow`
    });

    res.json(flow);
  })
);

flowsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const flow = await Flow.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!flow) return res.status(404).json({ error: 'Flow not found' });

    await flow.deleteOne();
    await FlowRun.deleteMany({ flowId: flow.id });

    recordAudit(req, { action: 'flow.delete', entityType: 'flow', entityId: flow.id, summary: `Deleted the "${flow.name}" flow` });
    res.json({ ok: true });
  })
);

/**
 * Dry-runs a flow against a message you type in.
 *
 * "Why didn't my automation fire?" is the question this whole feature will
 * generate support tickets over, and the honest answer is usually that a
 * keyword didn't match. This shows exactly which gate stopped it, without
 * sending anything to a real customer.
 */
flowsRouter.post(
  '/:id/simulate',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const flow = await Flow.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!flow) return res.status(404).json({ error: 'Flow not found' });

    const { text = '', status = 'delivered', providerType, contact = 'simulated-contact' } = req.body ?? {};

    const message = {
      _id: undefined,
      providerType: providerType ?? flow.providerType ?? 'whatsapp',
      direction: flow.trigger.type === 'message.inbound' ? 'inbound' : 'outbound',
      fromAddress: contact,
      toAddress: contact,
      type: 'text',
      status,
      payload: { text }
    };

    // Borrow a real conversation on this channel when one exists, so window
    // and template checks behave the way they would in earnest.
    const conversation = await Conversation.findOne({
      organizationId: req.session.organizationId,
      providerType: message.providerType
    }).sort({ lastMessageAt: -1 });

    const context = buildContext({ message, conversation });

    if (!triggerMatches(flow, context)) {
      return res.json({
        outcome: 'skipped',
        reason: 'The trigger did not match — check the keywords or statuses on the trigger.',
        context
      });
    }

    if (!evaluateConditions(flow, context)) {
      return res.json({ outcome: 'skipped', reason: 'The conditions did not match this message.', context });
    }

    const run = await runFlow({ flow, context, conversation, message, simulated: true });
    res.json({ outcome: run.status, reason: run.skipReason, steps: run.steps, context });
  })
);
