import { ApiKey } from '../models/ApiKey.js';
import { User } from '../models/User.js';
import { hashApiKey, looksLikeApiKey, extractBearer } from '../lib/apiKeys.js';
import { asyncHandler } from './asyncHandler.js';

export function isApiKeyRequest(req) {
  return looksLikeApiKey(extractBearer(req));
}

// Populates req.session with the same shape a cookie login produces, so every
// downstream route/guard works unchanged whether the caller used a browser
// session or an API key. Safe to assign directly because express-session is
// skipped for these requests (see app.js) — req.session is otherwise unset.
export const apiKeyAuth = asyncHandler(async (req, res, next) => {
  const token = extractBearer(req);
  if (!looksLikeApiKey(token)) return next();

  const apiKey = await ApiKey.findOne({ keyHash: hashApiKey(token) });
  if (!apiKey || apiKey.revokedAt) {
    return res.status(401).json({ error: 'Invalid or revoked API key' });
  }

  const user = await User.findById(apiKey.userId);
  if (!user) {
    return res.status(401).json({ error: 'The user this API key belongs to no longer exists' });
  }

  req.session = {
    userId: String(apiKey.userId),
    email: user.email,
    role: user.role,
    organizationId: String(apiKey.organizationId),
    isPlatformSuperadmin: false, // API keys never carry platform-level access
    viaApiKey: true
  };

  // Best-effort usage stamp; a failure here must not break the request.
  ApiKey.updateOne({ _id: apiKey._id }, { lastUsedAt: new Date() }).catch(() => {});

  next();
});
