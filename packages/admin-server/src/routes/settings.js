import { Router } from 'express';
import { AuditLog } from '../models/AuditLog.js';
import { Setting } from '../models/Setting.js';
import { Credential } from '../models/Credential.js';
import { Template } from '../models/Template.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { recordAudit } from '../lib/audit.js';

export const settingsRouter = Router();

settingsRouter.use(requireOrg);

/* ---------------- Audit log ---------------- */

settingsRouter.get(
  '/audit',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const skip = Number(req.query.skip) || 0;

    const query = { organizationId: req.session.organizationId };
    if (req.query.action) query.action = req.query.action;

    const [entries, total] = await Promise.all([
      AuditLog.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
      AuditLog.countDocuments(query)
    ]);

    res.json({ entries, total, limit, skip });
  })
);

/* ---------------- General + Appearance + Notifications ----------------
 * All three are key/value settings scoped to the organization, so they
 * share one store rather than three near-identical collections.
 * -------------------------------------------------------------------- */

const DEFAULTS = {
  // supportEmail is where the in-app help widget sends people it can't answer.
  general: { defaultProviderType: 'whatsapp', requestTimeoutMs: 10000, supportEmail: '' },
  appearance: {
    theme: 'system',
    accentColor: '#5b5bd6',
    backgroundMode: 'solid',
    // Empty means "follow the theme". A concrete colour here would override
    // the dark palette's background and leave dark mode looking broken.
    backgroundColor: '',
    backgroundImageUrl: '',
    logoUrl: '',
    faviconUrl: '',
    productName: 'CIF Admin'
  },
  notifications: { alertEmail: '', notifyOnFailure: true, notifyOnWebhookError: false }
};

settingsRouter.get(
  '/:group(general|appearance|notifications)',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { group } = req.params;
    const stored = await Setting.findOne({ organizationId: req.session.organizationId, group });
    res.json({ ...DEFAULTS[group], ...(stored?.value ?? {}) });
  })
);

settingsRouter.put(
  '/:group(general|appearance|notifications)',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { group } = req.params;

    // Only keys we know about are accepted — an unknown key is a typo or an
    // attempt to smuggle data into the settings blob.
    const allowed = Object.keys(DEFAULTS[group]);
    const incoming = req.body ?? {};
    const unknown = Object.keys(incoming).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
      return res.status(400).json({ error: `Unknown setting(s): ${unknown.join(', ')}` });
    }

    const merged = { ...DEFAULTS[group], ...incoming };
    await Setting.findOneAndUpdate(
      { organizationId: req.session.organizationId, group },
      { organizationId: req.session.organizationId, group, value: merged },
      { upsert: true, new: true }
    );

    recordAudit(req, { action: `settings.${group}.update`, entityType: 'setting', entityId: group, summary: `Updated ${group} settings` });
    res.json(merged);
  })
);

/* ---------------- Data & Backup ---------------- */

settingsRouter.get(
  '/export',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const organizationId = req.session.organizationId;
    const [credentials, templates, settings] = await Promise.all([
      Credential.find({ organizationId }).populate('providerId'),
      Template.find({ organizationId }),
      Setting.find({ organizationId })
    ]);

    recordAudit(req, { action: 'data.export', entityType: 'organization', entityId: organizationId, summary: 'Exported organization data' });

    res.json({
      exportedAt: new Date().toISOString(),
      version: 1,
      // Secrets are deliberately excluded — an export is a portable config
      // file, not a way to extract encrypted provider tokens in bulk.
      credentials: credentials.map((credential) => ({
        label: credential.providerId?.name,
        providerType: credential.providerId?.type,
        config: credential.config instanceof Map ? Object.fromEntries(credential.config) : credential.config ?? {},
        secretsRequired: [...credential.secrets.keys()]
      })),
      templates: templates.map((template) => ({
        providerType: template.providerType,
        name: template.name,
        language: template.language,
        subject: template.subject,
        category: template.category,
        body: template.body,
        exampleValues: template.exampleValues
      })),
      settings: settings.map((setting) => ({ group: setting.group, value: setting.value }))
    });
  })
);

settingsRouter.post(
  '/import',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { templates = [], settings = [] } = req.body ?? {};
    const organizationId = req.session.organizationId;

    let templatesImported = 0;
    let templatesSkipped = 0;

    for (const template of templates) {
      if (!template?.name || !template?.providerType) {
        templatesSkipped += 1;
        continue;
      }
      const existing = await Template.findOne({
        organizationId,
        providerType: template.providerType,
        name: template.name,
        language: template.language ?? ''
      });
      if (existing) {
        templatesSkipped += 1;
        continue;
      }
      await Template.create({ ...template, organizationId, status: 'draft', metaTemplateId: undefined });
      templatesImported += 1;
    }

    for (const setting of settings) {
      if (!DEFAULTS[setting?.group]) continue;
      await Setting.findOneAndUpdate(
        { organizationId, group: setting.group },
        { organizationId, group: setting.group, value: { ...DEFAULTS[setting.group], ...setting.value } },
        { upsert: true }
      );
    }

    recordAudit(req, {
      action: 'data.import',
      entityType: 'organization',
      entityId: organizationId,
      summary: `Imported ${templatesImported} template(s)`
    });

    // Credentials are never imported — they'd be missing their secrets, so a
    // "restored" credential would look configured but fail on first use.
    res.json({ templatesImported, templatesSkipped, credentialsImported: 0, note: 'Credentials must be re-entered manually — exports never include secrets.' });
  })
);
