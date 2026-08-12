import { Router } from 'express';
import { WhatsAppProvider, EmailProvider, SmsProvider, TelegramProvider, getProviderCredentialFields } from 'cif';
import { Provider } from '../models/Provider.js';
import { Credential } from '../models/Credential.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { encryptSecret } from '../lib/crypto.js';
import { requireProviderEntitlement } from '../lib/entitlements.js';
import { buildProviderOptions } from '../lib/providerOptions.js';
import { recordAudit } from '../lib/audit.js';

export const credentialsRouter = Router();

credentialsRouter.use(requireOrg);

function serialize(credential) {
  const config = credential.config instanceof Map ? Object.fromEntries(credential.config) : credential.config ?? {};
  return {
    id: credential.id,
    label: credential.providerId.name,
    providerType: credential.providerId.type,
    config,
    secretPreviews: Object.fromEntries(credential.secretPreviews ?? []),
    lastTestedAt: credential.lastTestedAt ?? null,
    lastTestStatus: credential.lastTestStatus ?? null,
    lastTestDetail: credential.lastTestDetail ?? null,
    createdAt: credential.createdAt
  };
}

// Splits an incoming { fieldKey: value, ... } body into encrypted secrets vs.
// plain config, per the field definitions for that provider type. Throws if
// providerType is unrecognized.
function splitFields(providerType, body) {
  const definition = getProviderCredentialFields(providerType);
  const secrets = {};
  const secretPreviews = {};
  const config = {};
  const missing = [];

  for (const field of definition.fields) {
    const value = body[field.key];

    if (value === undefined || value === '') {
      if (field.required) missing.push(field.label);
      continue;
    }

    if (field.secret) {
      secrets[field.key] = encryptSecret(String(value));
      secretPreviews[field.key] = `••••${String(value).slice(-4)}`;
    } else {
      config[field.key] = value;
    }
  }

  return { secrets, secretPreviews, config, missing };
}

async function runHealthCheck(providerType, options) {
  switch (providerType) {
    case 'whatsapp':
      return new WhatsAppProvider(options).getPhoneNumberInfo();
    case 'email':
      return new EmailProvider(options).verifyConnection();
    case 'sms':
      return new SmsProvider(options).verifyAccount();
    case 'telegram':
      return new TelegramProvider(options).getBotInfo();
    default:
      throw Object.assign(new Error(`No health check implemented for provider type: ${providerType}`), { unimplemented: true });
  }
}

credentialsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const credentials = await Credential.find({ organizationId: req.session.organizationId })
      .populate('providerId')
      .sort({ createdAt: 1 });
    res.json(credentials.map(serialize));
  })
);

credentialsRouter.post(
  '/',
  requireRole('admin'),
  requireProviderEntitlement(),
  asyncHandler(async (req, res) => {
    const { providerType = 'whatsapp', label, ...fields } = req.body ?? {};

    if (!label) {
      return res.status(400).json({ error: 'label is required' });
    }

    let split;
    try {
      split = splitFields(providerType, fields);
    } catch {
      return res.status(400).json({ error: `Unknown provider type: ${providerType}` });
    }
    if (split.missing.length > 0) {
      return res.status(400).json({ error: `Missing required fields: ${split.missing.join(', ')}` });
    }

    const organizationId = req.session.organizationId;
    const provider = await Provider.findOneAndUpdate(
      { organizationId, type: providerType, name: label },
      { organizationId, type: providerType, name: label },
      { upsert: true, new: true }
    );

    const credential = await Credential.create({
      organizationId,
      providerId: provider.id,
      secrets: split.secrets,
      secretPreviews: split.secretPreviews,
      config: split.config
    });

    const populated = await credential.populate('providerId');
    recordAudit(req, {
      action: 'credential.create',
      entityType: 'credential',
      entityId: credential.id,
      summary: `Added ${providerType} credential "${label}"`
    });
    res.status(201).json(serialize(populated));
  })
);

credentialsRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const credential = await Credential.findOne({ _id: req.params.id, organizationId: req.session.organizationId }).populate(
      'providerId'
    );
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }

    const { label, ...fields } = req.body ?? {};
    const definition = getProviderCredentialFields(credential.providerId.type);

    if (label) {
      credential.providerId.name = label;
      await credential.providerId.save();
    }

    let configChanged = false;
    for (const field of definition.fields) {
      const value = fields[field.key];
      if (value === undefined || value === '') continue;

      if (field.secret) {
        credential.secrets.set(field.key, encryptSecret(String(value)));
        credential.secretPreviews.set(field.key, `••••${String(value).slice(-4)}`);
      } else {
        credential.config[field.key] = value;
        configChanged = true;
      }
    }
    if (configChanged) credential.markModified('config');

    await credential.save();
    recordAudit(req, {
      action: 'credential.update',
      entityType: 'credential',
      entityId: credential.id,
      summary: `Updated credential "${credential.providerId.name}"`
    });
    res.json(serialize(credential));
  })
);

credentialsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const credential = await Credential.findOneAndDelete({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }
    recordAudit(req, {
      action: 'credential.delete',
      entityType: 'credential',
      entityId: credential.id,
      summary: `Deleted a credential`
    });
    res.status(204).end();
  })
);

credentialsRouter.post(
  '/:id/test',
  requireAuth,
  asyncHandler(async (req, res) => {
    const credential = await Credential.findOne({ _id: req.params.id, organizationId: req.session.organizationId }).populate(
      'providerId'
    );
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }

    const providerType = credential.providerId.type;
    const options = buildProviderOptions(credential, providerType);

    try {
      const detail = await runHealthCheck(providerType, options);

      credential.lastTestedAt = new Date();
      credential.lastTestStatus = 'verified';
      credential.lastTestDetail = detail;
      await credential.save();
      res.json({ status: 'verified', detail });
    } catch (error) {
      if (error.unimplemented) {
        return res.status(400).json({ error: error.message });
      }

      credential.lastTestedAt = new Date();
      credential.lastTestStatus = 'failed';
      credential.lastTestDetail = { message: error.message };
      await credential.save();
      res.json({ status: 'failed', detail: { message: error.message } });
    }
  })
);
