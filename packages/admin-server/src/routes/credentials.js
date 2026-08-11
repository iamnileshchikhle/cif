import { Router } from 'express';
import { WhatsAppProvider } from 'cif';
import { Provider } from '../models/Provider.js';
import { Credential } from '../models/Credential.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { encryptSecret, decryptSecret } from '../lib/crypto.js';

export const credentialsRouter = Router();

function serialize(credential) {
  return {
    id: credential.id,
    label: credential.providerId.name,
    providerType: credential.providerId.type,
    phoneNumberId: credential.phoneNumberId ?? null,
    accessTokenPreview: credential.accessTokenLast4 ? `••••${credential.accessTokenLast4}` : '••••',
    lastTestedAt: credential.lastTestedAt ?? null,
    lastTestStatus: credential.lastTestStatus ?? null,
    lastTestDetail: credential.lastTestDetail ?? null,
    createdAt: credential.createdAt
  };
}

credentialsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const credentials = await Credential.find().populate('providerId').sort({ createdAt: 1 });
    res.json(credentials.map(serialize));
  })
);

credentialsRouter.post(
  '/',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { providerType = 'whatsapp', label, accessToken, phoneNumberId, verifyToken } = req.body ?? {};

    if (!label || !accessToken || !phoneNumberId) {
      return res.status(400).json({ error: 'label, accessToken, and phoneNumberId are required' });
    }

    const provider = await Provider.findOneAndUpdate(
      { type: providerType, name: label },
      { type: providerType, name: label },
      { upsert: true, new: true }
    );

    const credential = await Credential.create({
      providerId: provider.id,
      accessToken: encryptSecret(accessToken),
      accessTokenLast4: accessToken.slice(-4),
      phoneNumberId,
      verifyToken: verifyToken ? encryptSecret(verifyToken) : undefined
    });

    const populated = await credential.populate('providerId');
    res.status(201).json(serialize(populated));
  })
);

credentialsRouter.patch(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const credential = await Credential.findById(req.params.id).populate('providerId');
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }

    const { label, accessToken, phoneNumberId, verifyToken } = req.body ?? {};

    if (label) {
      credential.providerId.name = label;
      await credential.providerId.save();
    }
    if (accessToken) {
      credential.accessToken = encryptSecret(accessToken);
      credential.accessTokenLast4 = accessToken.slice(-4);
    }
    if (phoneNumberId) {
      credential.phoneNumberId = phoneNumberId;
    }
    if (verifyToken) {
      credential.verifyToken = encryptSecret(verifyToken);
    }

    await credential.save();
    res.json(serialize(credential));
  })
);

credentialsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const credential = await Credential.findByIdAndDelete(req.params.id);
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }
    res.status(204).end();
  })
);

credentialsRouter.post(
  '/:id/test',
  requireAuth,
  asyncHandler(async (req, res) => {
    const credential = await Credential.findById(req.params.id).populate('providerId');
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }

    if (credential.providerId.type !== 'whatsapp') {
      return res.status(400).json({ error: `No health check implemented for provider type: ${credential.providerId.type}` });
    }

    const provider = new WhatsAppProvider({
      accessToken: decryptSecret(credential.accessToken),
      phoneNumberId: credential.phoneNumberId
    });

    try {
      const info = await provider.getPhoneNumberInfo();
      credential.lastTestedAt = new Date();
      credential.lastTestStatus = 'verified';
      credential.lastTestDetail = info;
      await credential.save();
      res.json({ status: 'verified', detail: info });
    } catch (error) {
      credential.lastTestedAt = new Date();
      credential.lastTestStatus = 'failed';
      credential.lastTestDetail = { message: error.message };
      await credential.save();
      res.json({ status: 'failed', detail: { message: error.message } });
    }
  })
);
