import crypto from 'node:crypto';
import { getConnector } from 'cif';

// The OAuth callback is a public URL — the platform redirects the user's
// browser to it, with no session and nothing of ours attached. Everything we
// need to trust about that request has to come from the `state` we sent out,
// which is why state is signed rather than being a random string in a table:
// no storage to grow, no cleanup job, and a tampered state fails to verify.

const STATE_TTL_MS = 10 * 60 * 1000;

function signingKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET is required to sign OAuth state');
  return secret;
}

export function encodeState(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Date.now(), nonce: crypto.randomBytes(8).toString('hex') })).toString(
    'base64url'
  );
  const signature = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function decodeState(state) {
  const [body, signature] = String(state ?? '').split('.');
  if (!body || !signature) throw new Error('Malformed state');

  const expected = crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('State signature does not verify');
  }

  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));

  // A short life limits how long a captured authorize URL is worth anything.
  if (Date.now() - payload.iat > STATE_TTL_MS) {
    throw new Error('This sign-in took too long — start again');
  }

  return payload;
}

/* ------------------------------------------------------------------ *
 * Per-family adapters. Everything platform-specific lives behind this
 * shape, so adding TikTok is a new adapter rather than a new code path.
 * ------------------------------------------------------------------ */

const META_VERSION = 'v21.0';

// Overridable so tests can point the whole flow at a stand-in server instead
// of reaching Facebook, and so a self-hosted deployment can pin a version.
function metaHosts() {
  return {
    dialog: process.env.META_OAUTH_DIALOG_URL || `https://www.facebook.com/${META_VERSION}/dialog/oauth`,
    graph: process.env.META_GRAPH_URL || `https://graph.facebook.com/${META_VERSION}`
  };
}

const ADAPTERS = {
  meta: {
    isConfigured() {
      return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
    },

    authorizeUrl({ connector, redirectUri, state }) {
      const url = new URL(metaHosts().dialog);
      url.searchParams.set('client_id', process.env.META_APP_ID);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('state', state);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', getConnector(connector).scopes.join(','));
      return url.toString();
    },

    async exchangeCode({ code, redirectUri }) {
      const url = new URL(`${metaHosts().graph}/oauth/access_token`);
      url.searchParams.set('client_id', process.env.META_APP_ID);
      url.searchParams.set('client_secret', process.env.META_APP_SECRET);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('code', code);

      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error?.message ?? `Token exchange failed (${response.status})`);
      }

      // Meta hands back a short-lived token; exchanging it for a long-lived one
      // is what stops every connection dying after an hour or two.
      const longLived = await this.exchangeForLongLived(data.access_token).catch(() => null);
      const token = longLived ?? data;

      return {
        accessToken: token.access_token,
        // Meta reports a lifetime, not an instant.
        expiresAt: token.expires_in ? new Date(Date.now() + Number(token.expires_in) * 1000) : null
      };
    },

    async exchangeForLongLived(shortLivedToken) {
      const url = new URL(`${metaHosts().graph}/oauth/access_token`);
      url.searchParams.set('grant_type', 'fb_exchange_token');
      url.searchParams.set('client_id', process.env.META_APP_ID);
      url.searchParams.set('client_secret', process.env.META_APP_SECRET);
      url.searchParams.set('fb_exchange_token', shortLivedToken);

      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return null;
      return response.json();
    },

    async identify(accessToken) {
      const url = new URL(`${metaHosts().graph}/me`);
      url.searchParams.set('fields', 'id,name');
      url.searchParams.set('access_token', accessToken);

      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? 'Could not read the connected account');

      return { id: data.id, name: data.name ?? '' };
    },

    /**
     * The assets this authorization covers — the step between "signed in" and
     * "ready to send". A Meta login is not itself a Page.
     */
    async listAssets({ connector, accessToken }) {
      const graph = metaHosts().graph;

      if (connector === 'whatsapp') {
        const url = new URL(`${graph}/me/businesses`);
        url.searchParams.set('access_token', accessToken);

        const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        const data = await response.json();
        // Without this check a rejected token reads as "you have no accounts",
        // which sends the user hunting through Meta's settings for a problem
        // that is actually here.
        if (!response.ok) throw new Error(data?.error?.message ?? 'Could not list the connected accounts');

        return (data.data ?? []).map((business) => ({
          id: business.id,
          name: business.name,
          detail: 'WhatsApp Business Account'
        }));
      }

      // Messenger and Instagram both hang off Pages.
      const url = new URL(`${graph}/me/accounts`);
      url.searchParams.set('fields', 'id,name,access_token,instagram_business_account{id,username}');
      url.searchParams.set('access_token', accessToken);

      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? 'Could not list the connected accounts');

      const pages = data.data ?? [];

      if (connector === 'instagram') {
        return pages
          .filter((page) => page.instagram_business_account)
          .map((page) => ({
            id: page.instagram_business_account.id,
            name: page.instagram_business_account.username ?? page.name,
            detail: `via the ${page.name} Page`,
            // Page tokens, not the user token, are what act on a Page.
            token: page.access_token
          }));
      }

      return pages.map((page) => ({ id: page.id, name: page.name, detail: 'Facebook Page', token: page.access_token }));
    }
  }
};

export function getAdapter(connectorKey) {
  const connector = getConnector(connectorKey);
  const adapter = ADAPTERS[connector.family];
  if (!adapter) throw new Error(`No OAuth adapter for ${connector.family}`);
  return adapter;
}

export function isConnectorConfigured(connectorKey) {
  const connector = getConnector(connectorKey);
  if (connector.auth !== 'oauth') return true;

  try {
    return getAdapter(connectorKey).isConfigured();
  } catch {
    return false;
  }
}

/**
 * Where the platform sends the browser back to. Must match what's registered
 * in the platform's app settings exactly, so it's derived from one setting
 * rather than from the incoming request.
 */
export function redirectUriFor(connectorKey) {
  const base = process.env.PUBLIC_WEBHOOK_BASE_URL || 'http://localhost:4000';
  return `${base}/oauth/callback/${connectorKey}`;
}
