import crypto from 'node:crypto';

const PREFIX = 'cif_sk_';

export function generateApiKey() {
  const raw = `${PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
  return { raw, hash: hashApiKey(raw), preview: `${PREFIX}…${raw.slice(-4)}` };
}

export function hashApiKey(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function looksLikeApiKey(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function extractBearer(req) {
  const header = req.get('authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}
