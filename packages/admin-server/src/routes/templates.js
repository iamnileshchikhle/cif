import { Router } from 'express';
import { WhatsAppProvider, WhatsAppTemplateManager, getTemplateCapabilities, validateTemplatePayload } from 'cif';
import { Template } from '../models/Template.js';
import { Credential } from '../models/Credential.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireProviderEntitlement } from '../lib/entitlements.js';
import { buildProviderOptions } from '../lib/providerOptions.js';

export const templatesRouter = Router();

templatesRouter.use(requireOrg);

templatesRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const templates = await Template.find({ organizationId: req.session.organizationId }).sort({ updatedAt: -1 });
    res.json(templates);
  })
);

templatesRouter.post(
  '/',
  requireRole('admin'),
  requireProviderEntitlement(),
  asyncHandler(async (req, res) => {
    const { providerType = 'whatsapp', name, category, subject, body = '', exampleValues = [], components = [] } = req.body ?? {};

    let capabilities;
    try {
      capabilities = getTemplateCapabilities(providerType);
    } catch {
      return res.status(400).json({ error: `Unknown provider type: ${providerType}` });
    }

    const language = capabilities.fields.includes('language') ? req.body?.language || capabilities.languageDefault : '';

    const errors = validateTemplatePayload(providerType, { name, language, category, subject });
    if (errors.length > 0) {
      return res.status(400).json({ error: errors.join('; ') });
    }

    try {
      const template = await Template.create({
        organizationId: req.session.organizationId,
        providerType,
        name,
        language: language || '',
        category: category || '',
        subject: subject || '',
        body,
        exampleValues,
        components
      });
      res.status(201).json(template);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ error: 'A template with that name and language already exists for this provider' });
      }
      throw error;
    }
  })
);

templatesRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const template = await Template.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!template) {
      return res.status(404).json({ error: 'Template not found' });
    }

    const capabilities = getTemplateCapabilities(template.providerType);
    const { body, category, subject, status, exampleValues, components } = req.body ?? {};

    if (body !== undefined) template.body = body;
    if (subject !== undefined) template.subject = subject;
    if (category !== undefined) template.category = category;
    if (exampleValues !== undefined) template.exampleValues = exampleValues;
    if (components !== undefined) template.components = components;

    if (status !== undefined) {
      if (capabilities.requiresApproval) {
        return res.status(400).json({
          error: `${capabilities.label} template status is set by Meta's review process — use submit / refresh-status instead of setting it manually.`
        });
      }
      if (!capabilities.statusOptions.includes(status)) {
        return res.status(400).json({ error: `status must be one of: ${capabilities.statusOptions.join(', ')}` });
      }
      template.status = status;
    }

    await template.save();
    res.json(template);
  })
);

templatesRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const template = await Template.findOneAndDelete({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!template) {
      return res.status(404).json({ error: 'Template not found' });
    }
    res.status(204).end();
  })
);

templatesRouter.post(
  '/:id/submit',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const template = await Template.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!template) {
      return res.status(404).json({ error: 'Template not found' });
    }

    const capabilities = getTemplateCapabilities(template.providerType);
    if (!capabilities.requiresApproval) {
      return res.status(400).json({ error: `${capabilities.label} templates don't go through an approval process` });
    }

    const { credentialId } = req.body ?? {};
    if (!credentialId) {
      return res.status(400).json({ error: 'credentialId is required — templates are submitted under a specific WhatsApp Business Account' });
    }

    // Scoped by organizationId too — otherwise one org could submit a
    // template using another org's WhatsApp credential by guessing its id.
    const credential = await Credential.findOne({ _id: credentialId, organizationId: req.session.organizationId }).populate(
      'providerId'
    );
    if (!credential || credential.providerId.type !== template.providerType) {
      return res.status(400).json({ error: 'credentialId must reference a credential for this provider type in your organization' });
    }

    const credentialOptions = buildProviderOptions(credential, 'whatsapp');
    if (!credentialOptions.wabaId) {
      return res.status(400).json({ error: 'That credential has no WhatsApp Business Account ID (wabaId) configured' });
    }

    const provider = new WhatsAppProvider(credentialOptions);
    const manager = new WhatsAppTemplateManager(provider);

    try {
      const result = await manager.submit({
        wabaId: credentialOptions.wabaId,
        name: template.name,
        language: template.language,
        category: template.category,
        body: template.body,
        exampleValues: template.exampleValues,
        components: template.components
      });

      template.metaTemplateId = result.metaTemplateId;
      template.status = result.status;
      template.category = result.category;
      template.submittedViaCredentialId = credential.id;
      template.submittedAt = new Date();
      template.rejectedReason = undefined;
      await template.save();

      res.json(template);
    } catch (error) {
      // error.status is only set on errors that actually reached Meta's API
      // (see apiError() in whatsapp-templates.js) — anything else is our own
      // pre-flight validation rejecting the request before any network call.
      res.status(error.status ? 502 : 400).json({ error: error.message });
    }
  })
);

templatesRouter.post(
  '/:id/refresh-status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const template = await Template.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!template) {
      return res.status(404).json({ error: 'Template not found' });
    }

    if (!template.metaTemplateId || !template.submittedViaCredentialId) {
      return res.status(400).json({ error: 'Template has not been submitted to Meta yet' });
    }

    const credential = await Credential.findOne({
      _id: template.submittedViaCredentialId,
      organizationId: req.session.organizationId
    });
    if (!credential) {
      return res.status(400).json({ error: 'The credential this template was submitted under no longer exists' });
    }

    const provider = new WhatsAppProvider(buildProviderOptions(credential, 'whatsapp'));
    const manager = new WhatsAppTemplateManager(provider);

    try {
      const result = await manager.getStatus({ templateId: template.metaTemplateId });
      template.status = result.status;
      template.category = result.category ?? template.category;
      template.rejectedReason = result.rejectedReason ?? undefined;
      await template.save();
      res.json(template);
    } catch (error) {
      res.status(502).json({ error: error.message });
    }
  })
);
