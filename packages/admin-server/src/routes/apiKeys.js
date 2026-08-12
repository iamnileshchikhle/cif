import { Router } from 'express';
import { ApiKey } from '../models/ApiKey.js';
import { requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { generateApiKey } from '../lib/apiKeys.js';
import { recordAudit } from '../lib/audit.js';

export const apiKeysRouter = Router();

apiKeysRouter.use(requireRole('admin'), requireOrg);

function serialize(apiKey) {
  return {
    id: apiKey.id,
    label: apiKey.label,
    keyPreview: apiKey.keyPreview,
    lastUsedAt: apiKey.lastUsedAt ?? null,
    revokedAt: apiKey.revokedAt ?? null,
    createdAt: apiKey.createdAt
  };
}

apiKeysRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const keys = await ApiKey.find({ organizationId: req.session.organizationId }).sort({ createdAt: -1 });
    res.json(keys.map(serialize));
  })
);

apiKeysRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const { label } = req.body ?? {};
    if (!label?.trim()) {
      return res.status(400).json({ error: 'label is required' });
    }

    // An API key can't be used to mint further API keys — that would let a
    // leaked key silently extend its own lifetime past a revoke.
    if (req.session.viaApiKey) {
      return res.status(403).json({ error: 'API keys cannot create other API keys — sign in to the console to do that' });
    }

    const { raw, hash, preview } = generateApiKey();

    const apiKey = await ApiKey.create({
      organizationId: req.session.organizationId,
      userId: req.session.userId,
      label: label.trim(),
      keyHash: hash,
      keyPreview: preview
    });

    recordAudit(req, { action: 'apikey.create', entityType: 'apiKey', entityId: apiKey.id, summary: `Created API key "${apiKey.label}"` });

    // The only time the full key is ever returned.
    res.status(201).json({ ...serialize(apiKey), key: raw });
  })
);

apiKeysRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const apiKey = await ApiKey.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!apiKey) {
      return res.status(404).json({ error: 'API key not found' });
    }

    // Revoked rather than deleted, so the audit trail of what existed survives.
    apiKey.revokedAt = new Date();
    await apiKey.save();
    recordAudit(req, { action: 'apikey.revoke', entityType: 'apiKey', entityId: apiKey.id, summary: `Revoked API key "${apiKey.label}"` });

    res.json(serialize(apiKey));
  })
);
