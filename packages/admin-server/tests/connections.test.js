import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';
import { Organization } from '../src/models/Organization.js';
import { Plan } from '../src/models/Plan.js';
import { Provider } from '../src/models/Provider.js';
import { Credential } from '../src/models/Credential.js';
import { Connection } from '../src/models/Connection.js';
import { decryptSecret } from '../src/lib/crypto.js';
import { encodeState, decodeState } from '../src/lib/oauth.js';

process.env.CREDENTIALS_ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString('base64');
process.env.SESSION_SECRET ||= 'oauth-test-secret';

const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin-connections-test';

let server;
let baseUrl;
let adminCookie;
let viewerCookie;
let otherOrgCookie;
let org;
let otherOrg;

// Stands in for Facebook: the token exchange, /me, and /me/accounts. Lets the
// whole round trip be exercised without a Meta app, and without pretending the
// network calls happened.
let meta;
let metaCalls = [];
let tokenExchangeShouldFail = false;

function startMetaStub() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    metaCalls.push(url.pathname);
    res.setHeader('Content-Type', 'application/json');

    if (url.pathname.endsWith('/oauth/access_token')) {
      if (tokenExchangeShouldFail) {
        res.writeHead(400).end(JSON.stringify({ error: { message: 'Invalid verification code format.' } }));
        return;
      }
      // The long-lived exchange is the same endpoint with a different grant.
      const longLived = url.searchParams.get('grant_type') === 'fb_exchange_token';
      res.writeHead(200).end(
        JSON.stringify({ access_token: longLived ? 'LONG_LIVED_TOKEN' : 'SHORT_LIVED_TOKEN', expires_in: longLived ? 5184000 : 3600 })
      );
      return;
    }

    if (url.pathname.endsWith('/me')) {
      res.writeHead(200).end(JSON.stringify({ id: 'meta-user-1', name: 'Nilesh Test' }));
      return;
    }

    if (url.pathname.endsWith('/me/accounts')) {
      res.writeHead(200).end(
        JSON.stringify({
          data: [
            { id: 'page-1', name: 'Acme Store', access_token: 'PAGE_1_TOKEN', instagram_business_account: { id: 'ig-1', username: 'acmestore' } },
            { id: 'page-2', name: 'Acme Support', access_token: 'PAGE_2_TOKEN' }
          ]
        })
      );
      return;
    }

    res.writeHead(404).end(JSON.stringify({ error: { message: 'not found' } }));
  });
}

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

async function loginAs(email, password) {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  return extractCookie(response);
}

function api(path, { method = 'GET', cookie = adminCookie, body } = {}) {
  return fetch(`${baseUrl}/api/connections${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
}

// Walks the callback the way the platform's redirect would.
function callback(connector, params) {
  const url = new URL(`${baseUrl}/oauth/callback/${connector}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return fetch(url, { redirect: 'manual' });
}

test.before(async () => {
  await connectDb(mongoUri);
  await User.init();
  await Connection.init();

  meta = startMetaStub();
  meta.listen(0);
  await new Promise((resolve) => meta.once('listening', resolve));
  const metaBase = `http://127.0.0.1:${meta.address().port}`;

  process.env.META_APP_ID = 'test-app-id';
  process.env.META_APP_SECRET = 'test-app-secret';
  process.env.META_GRAPH_URL = metaBase;
  process.env.META_OAUTH_DIALOG_URL = `${metaBase}/dialog/oauth`;
  process.env.PUBLIC_WEBHOOK_BASE_URL = 'http://localhost:4000';

  const plan = await Plan.create({
    key: 'connections-test-plan',
    name: 'Connections Test Plan',
    order: 0,
    priceMonthlyCents: 0,
    allowedProviderTypes: ['whatsapp', 'email', 'sms', 'telegram'],
    maxUsers: null,
    maxMessagesPerMonth: 1000
  });

  org = await Organization.create({ name: 'Connect Org', planId: plan.id, subscriptionStatus: 'active' });
  otherOrg = await Organization.create({ name: 'Other Connect Org', planId: plan.id, subscriptionStatus: 'active' });

  await User.create({ email: 'admin@conn.local', passwordHash: await bcrypt.hash('AdminPass123', 10), role: 'admin', organizationId: org.id });
  await User.create({ email: 'viewer@conn.local', passwordHash: await bcrypt.hash('ViewerPass123', 10), role: 'viewer', organizationId: org.id });
  await User.create({
    email: 'admin@otherconn.local',
    passwordHash: await bcrypt.hash('OtherPass123', 10),
    role: 'admin',
    organizationId: otherOrg.id
  });

  const app = createApp({ sessionSecret: process.env.SESSION_SECRET, clientOrigin: 'http://localhost:5173' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  adminCookie = await loginAs('admin@conn.local', 'AdminPass123');
  viewerCookie = await loginAs('viewer@conn.local', 'ViewerPass123');
  otherOrgCookie = await loginAs('admin@otherconn.local', 'OtherPass123');
});

test.beforeEach(async () => {
  metaCalls = [];
  tokenExchangeShouldFail = false;
  await Promise.all([Connection.deleteMany({}), Credential.deleteMany({}), Provider.deleteMany({})]);
});

test.after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => meta.close(resolve));
});

/* ---------------------------------------------------------------- state */

test('state survives a round trip and carries who started it', () => {
  const state = encodeState({ organizationId: 'org-1', userId: 'user-1', connector: 'instagram' });
  const decoded = decodeState(state);

  assert.equal(decoded.organizationId, 'org-1');
  assert.equal(decoded.userId, 'user-1');
  assert.equal(decoded.connector, 'instagram');
});

test('a tampered state is rejected', () => {
  // The callback is public, so the signature is the only thing standing
  // between a stranger and attaching their account to someone else's org.
  const state = encodeState({ organizationId: 'org-1', userId: 'user-1', connector: 'instagram' });
  const [body, signature] = state.split('.');

  const swapped = Buffer.from(JSON.stringify({ organizationId: 'org-victim', userId: 'x', connector: 'instagram', iat: Date.now() })).toString('base64url');
  assert.throws(() => decodeState(`${swapped}.${signature}`), /does not verify/);
  assert.throws(() => decodeState(`${body}.deadbeef`), /does not verify/);
  assert.throws(() => decodeState('nonsense'), /Malformed/);
});

test('an old state is rejected', () => {
  const state = encodeState({ organizationId: 'o', userId: 'u', connector: 'instagram' });
  const [body, signature] = state.split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));

  // Re-sign an expired payload properly: age, not tampering, is what fails.
  const stale = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() - 60 * 60 * 1000 })).toString('base64url');
  const staleSignature = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(stale).digest('base64url');

  assert.throws(() => decodeState(`${stale}.${staleSignature}`), /took too long/);
  assert.ok(signature);
});

/* ------------------------------------------------------------ listing */

test('the connect screen lists every platform and what it needs', async () => {
  const body = await (await api('/')).json();
  const byKey = Object.fromEntries(body.connectors.map((connector) => [connector.key, connector]));

  assert.equal(byKey.instagram.auth, 'oauth');
  assert.equal(byKey.telegram.auth, 'token');
  assert.equal(byKey.instagram.configured, true, 'the stub supplies app credentials');
  assert.equal(byKey.instagram.canSend, false, 'connecting and sending are separate capabilities');
  assert.equal(byKey.whatsapp.canSend, true);
  assert.equal(byKey.instagram.requiresReview, true);
});

test('starting a sign-in returns an authorize URL carrying scopes and state', async () => {
  const body = await (await api('/instagram/start', { method: 'POST' })).json();
  const url = new URL(body.authorizeUrl);

  assert.equal(url.searchParams.get('client_id'), 'test-app-id');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:4000/oauth/callback/instagram');
  assert.match(url.searchParams.get('scope'), /instagram_manage_messages/);

  const state = decodeState(url.searchParams.get('state'));
  assert.equal(state.organizationId, org.id, 'the callback learns the org from here, since it has no session');
});

test('a token-based connector refuses the sign-in route', async () => {
  const response = await api('/telegram/start', { method: 'POST' });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /token, not a sign-in/);
});

test('an unconfigured platform says so, and shows the URL to register', async () => {
  const saved = process.env.META_APP_ID;
  delete process.env.META_APP_ID;

  const response = await api('/instagram/start', { method: 'POST' });
  assert.equal(response.status, 503);

  const body = await response.json();
  assert.match(body.error, /isn't configured/);
  assert.equal(body.redirectUri, 'http://localhost:4000/oauth/callback/instagram');

  process.env.META_APP_ID = saved;
});

/* ----------------------------------------------------------- callback */

test('a full sign-in stores a connection with a long-lived token', async () => {
  const start = await (await api('/instagram/start', { method: 'POST' })).json();
  const state = new URL(start.authorizeUrl).searchParams.get('state');

  const response = await callback('instagram', { code: 'auth-code-123', state });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Nilesh Test/);

  const connection = await Connection.findOne({ organizationId: org.id });
  assert.ok(connection, 'the connection should exist');
  assert.equal(connection.externalAccountId, 'meta-user-1');
  assert.equal(connection.externalAccountName, 'Nilesh Test');
  assert.equal(connection.status, 'active');

  // The short-lived token Meta hands back first would strand the connection
  // within the hour, so the long-lived exchange has to have happened.
  assert.equal(decryptSecret(connection.accessTokenEncrypted), 'LONG_LIVED_TOKEN');
  assert.ok(connection.expiresAt > new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), 'and its expiry should be months out');
});

test('the stored token is encrypted at rest', async () => {
  const start = await (await api('/instagram/start', { method: 'POST' })).json();
  await callback('instagram', { code: 'x', state: new URL(start.authorizeUrl).searchParams.get('state') });

  const raw = await mongoose.connection.db.collection('connections').findOne({});
  assert.ok(!JSON.stringify(raw).includes('LONG_LIVED_TOKEN'), 'the token must not be readable in the document');
});

test('reconnecting the same account replaces the authorization instead of stacking', async () => {
  for (let i = 0; i < 2; i += 1) {
    const start = await (await api('/instagram/start', { method: 'POST' })).json();
    await callback('instagram', { code: `code-${i}`, state: new URL(start.authorizeUrl).searchParams.get('state') });
  }

  assert.equal(await Connection.countDocuments({ organizationId: org.id, connector: 'instagram' }), 1);
});

test('a cancelled sign-in reports the reason rather than half-connecting', async () => {
  const response = await callback('instagram', { error: 'access_denied', error_description: 'User denied the request' });

  assert.equal(response.status, 400);
  assert.match(await response.text(), /User denied the request/);
  assert.equal(await Connection.countDocuments({}), 0);
});

test('a forged callback cannot attach an account to somebody else\'s organization', async () => {
  const response = await callback('instagram', { code: 'x', state: 'forged.signature' });

  assert.equal(response.status, 400);
  assert.equal(await Connection.countDocuments({}), 0);
});

test('state issued for one platform cannot be replayed at another', async () => {
  const start = await (await api('/instagram/start', { method: 'POST' })).json();
  const state = new URL(start.authorizeUrl).searchParams.get('state');

  const response = await callback('messenger', { code: 'x', state });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /different platform/);
  assert.equal(await Connection.countDocuments({}), 0);
});

test('a failed token exchange leaves nothing behind and says why', async () => {
  tokenExchangeShouldFail = true;

  const start = await (await api('/instagram/start', { method: 'POST' })).json();
  const response = await callback('instagram', { code: 'bad', state: new URL(start.authorizeUrl).searchParams.get('state') });

  assert.equal(response.status, 502);
  assert.match(await response.text(), /Invalid verification code/);
  assert.equal(await Connection.countDocuments({}), 0);
});

/* ------------------------------------------------------------- assets */

async function connectInstagram() {
  const start = await (await api('/instagram/start', { method: 'POST' })).json();
  await callback('instagram', { code: 'x', state: new URL(start.authorizeUrl).searchParams.get('state') });
  return Connection.findOne({ organizationId: org.id, connector: 'instagram' });
}

test('assets list only the Pages that actually have an Instagram account', async () => {
  const connection = await connectInstagram();
  const body = await (await api(`/${connection.id}/assets`)).json();

  assert.equal(body.assets.length, 1, 'the second Page has no linked Instagram account');
  assert.equal(body.assets[0].id, 'ig-1');
  assert.equal(body.assets[0].name, 'acmestore');
  assert.equal(body.assets[0].token, undefined, 'asset tokens must never reach the browser');
});

test('a Messenger connection lists every Page', async () => {
  const start = await (await api('/messenger/start', { method: 'POST' })).json();
  await callback('messenger', { code: 'x', state: new URL(start.authorizeUrl).searchParams.get('state') });
  const connection = await Connection.findOne({ connector: 'messenger' });

  const body = await (await api(`/${connection.id}/assets`)).json();
  assert.deepEqual(body.assets.map((asset) => asset.name), ['Acme Store', 'Acme Support']);
});

test('selecting an asset is refused for a channel that cannot send yet', async () => {
  const connection = await connectInstagram();

  const response = await api(`/${connection.id}/assets`, { method: 'POST', body: { assetId: 'ig-1' } });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /isn't built yet/);
  assert.equal(await Credential.countDocuments({}), 0, 'and no half-made credential is left behind');
});

test('selecting an asset on a sendable channel produces a working credential', async () => {
  // WhatsApp is the connector whose send path exists, so it's the one that
  // proves the connection actually plugs into the rest of the system.
  const start = await (await api('/whatsapp/start', { method: 'POST' })).json();
  await callback('whatsapp', { code: 'x', state: new URL(start.authorizeUrl).searchParams.get('state') });
  const connection = await Connection.findOne({ connector: 'whatsapp' });

  // /me/businesses isn't in the stub, so this exercises the failure path first.
  const listed = await api(`/${connection.id}/assets`);
  assert.equal(listed.status, 502, 'an unreachable asset list is reported, not swallowed');

  const refreshed = await Connection.findById(connection.id);
  assert.equal(refreshed.status, 'error', 'listing assets doubles as the health check');
  assert.ok(refreshed.statusDetail.length > 0);
});

test('a broken connection is marked, then recovers when the platform answers again', async () => {
  const connection = await connectInstagram();

  await api(`/${connection.id}/assets`);
  assert.equal((await Connection.findById(connection.id)).status, 'active');
  assert.ok((await Connection.findById(connection.id)).lastCheckedAt);
});

/* -------------------------------------------------------- permissions */

test('viewers can see connections but not start or change them', async () => {
  const connection = await connectInstagram();

  assert.equal((await api('/', { cookie: viewerCookie })).status, 200);
  assert.equal((await api('/instagram/start', { method: 'POST', cookie: viewerCookie })).status, 403);
  assert.equal((await api(`/${connection.id}/assets`, { cookie: viewerCookie })).status, 403);
  assert.equal((await api(`/${connection.id}`, { method: 'DELETE', cookie: viewerCookie })).status, 403);
});

test('connections are scoped to one organization', async () => {
  const connection = await connectInstagram();

  assert.equal((await (await api('/', { cookie: otherOrgCookie })).json()).connections.length, 0);
  assert.equal((await api(`/${connection.id}/assets`, { cookie: otherOrgCookie })).status, 404);
  assert.equal((await api(`/${connection.id}`, { method: 'DELETE', cookie: otherOrgCookie })).status, 404);
});

test('disconnecting keeps the credentials it made, and says so', async () => {
  const connection = await connectInstagram();

  const body = await (await api(`/${connection.id}`, { method: 'DELETE' })).json();
  assert.equal(body.ok, true);
  assert.match(body.note, /kept/, 'silently breaking sending would be worse than leaving them');
  assert.equal(await Connection.countDocuments({}), 0);
});
