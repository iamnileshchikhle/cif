import { Router } from 'express';
import { CONNECTORS, getConnector } from 'cif';
import { Connection } from '../models/Connection.js';
import { Provider } from '../models/Provider.js';
import { Credential } from '../models/Credential.js';
import { requireAuth, requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { encryptSecret, decryptSecret } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';
import { encodeState, decodeState, getAdapter, isConnectorConfigured, redirectUriFor } from '../lib/oauth.js';
import { createDemoConnection, simulateInbound } from '../lib/demo.js';
import { Message } from '../models/Message.js';
import { Conversation } from '../models/Conversation.js';
import { Flow } from '../models/Flow.js';

/* ------------------------------------------------------------------ *
 * Authenticated half — starting a connection and managing it after.
 * ------------------------------------------------------------------ */
export const connectionsRouter = Router();

connectionsRouter.use(requireOrg);

function serialize(connection) {
  return {
    id: connection.id,
    connector: connection.connector,
    externalAccountId: connection.externalAccountId,
    externalAccountName: connection.externalAccountName,
    scopes: connection.scopes,
    status: connection.status,
    statusDetail: connection.statusDetail,
    expiresAt: connection.expiresAt,
    lastCheckedAt: connection.lastCheckedAt,
    isDemo: connection.isDemo,
    createdAt: connection.createdAt
  };
}

// What the connect screen shows: every platform, whether it can be connected
// on this deployment, and what's already connected.
connectionsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const connections = await Connection.find({ organizationId: req.session.organizationId }).sort({ createdAt: -1 });

    res.json({
      connectors: Object.entries(CONNECTORS).map(([key, connector]) => ({
        key,
        label: connector.label,
        auth: connector.auth,
        blurb: connector.blurb,
        note: connector.note ?? '',
        tokenFallback: Boolean(connector.tokenFallback),
        canSend: Boolean(connector.sendImplemented),
        requiresReview: connector.requiresReview,
        // Whether a real integration exists at all, as opposed to only a demo.
        real: connector.real !== false,
        demoAvailable: Boolean(connector.messageProviderType),
        sendImplemented: Boolean(connector.sendImplemented),
        // False when this deployment has no app credentials for the platform —
        // the button has to say why rather than failing on click.
        configured: connector.real !== false && isConnectorConfigured(key)
      })),
      connections: connections.map(serialize)
    });
  })
);

/**
 * One connection in full: who it is on the platform, which channel it feeds,
 * how much has gone through it, and what's watching it.
 *
 * Everything here is already scattered across Credentials, Messages, Inbox and
 * Flows. Gathering it per account is the difference between "is Instagram
 * working?" being one glance or four screens.
 */
connectionsRouter.get(
  '/:id/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const organizationId = req.session.organizationId;

    const connection = await Connection.findOne({ _id: req.params.id, organizationId });
    if (!connection) return res.status(404).json({ error: 'Connection not found' });

    const connector = getConnector(connection.connector);
    const providerType = connector.messageProviderType;

    // The credentials this connection produced, and the channel they feed.
    const credentials = await Credential.find({ organizationId, 'config.connectionId': connection.id }).populate('providerId');

    const credentialIds = credentials.map((credential) => credential._id);
    const scope = { organizationId, ...(credentialIds.length > 0 ? { credentialId: { $in: credentialIds } } : { credentialId: null }) };

    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [sent, received, failed, recentSent, conversations, unread, lastMessage, flows] = await Promise.all([
      Message.countDocuments({ ...scope, direction: 'outbound' }),
      Message.countDocuments({ ...scope, direction: 'inbound' }),
      Message.countDocuments({ ...scope, status: 'failed' }),
      Message.countDocuments({ ...scope, direction: 'outbound', createdAt: { $gte: since } }),
      Conversation.countDocuments(scope),
      Conversation.countDocuments({ ...scope, unreadCount: { $gt: 0 } }),
      Message.findOne(scope).sort({ createdAt: -1 }).select('createdAt direction status'),
      // Flows aimed at this channel, or at everything.
      providerType
        ? Flow.find({ organizationId, $or: [{ providerType }, { providerType: null }] }).select('name enabled providerType')
        : []
    ]);

    res.json({
      connection: serialize(connection),
      connector: {
        key: connection.connector,
        label: connector.label,
        auth: connector.auth,
        blurb: connector.blurb,
        note: connector.note ?? '',
        channel: providerType,
        sendImplemented: Boolean(connector.sendImplemented),
        canReceive: ['whatsapp', 'sms', 'telegram'].includes(providerType),
        scopes: connector.scopes ?? []
      },
      channels: credentials.map((credential) => ({
        credentialId: credential.id,
        label: credential.providerId?.name ?? '—',
        providerType: credential.providerId?.type ?? null,
        isDemo: Boolean(credential.config?.demo),
        externalAssetId: credential.config?.externalAssetId ?? null,
        lastTestStatus: credential.lastTestStatus ?? null,
        lastTestedAt: credential.lastTestedAt ?? null
      })),
      activity: {
        sent,
        received,
        failed,
        sentLast30Days: recentSent,
        conversations,
        unread,
        lastMessageAt: lastMessage?.createdAt ?? null
      },
      flows: flows.map((flow) => ({ id: flow.id, name: flow.name, enabled: flow.enabled, scoped: Boolean(flow.providerType) }))
    });
  })
);

connectionsRouter.post(
  '/:connector/start',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    let connector;
    try {
      connector = getConnector(req.params.connector);
    } catch {
      return res.status(404).json({ error: 'Unknown connector' });
    }

    if (connector.auth !== 'oauth') {
      return res.status(400).json({ error: `${connector.label} is connected with a token, not a sign-in.` });
    }

    if (!isConnectorConfigured(req.params.connector)) {
      return res.status(503).json({
        error: `${connector.label} sign-in isn't configured on this deployment. Set META_APP_ID and META_APP_SECRET, and register the redirect URL below in the platform's app settings.`,
        redirectUri: redirectUriFor(req.params.connector)
      });
    }

    const state = encodeState({
      organizationId: String(req.session.organizationId),
      userId: String(req.session.userId),
      connector: req.params.connector
    });

    res.json({
      authorizeUrl: getAdapter(req.params.connector).authorizeUrl({
        connector: req.params.connector,
        redirectUri: redirectUriFor(req.params.connector),
        state
      })
    });
  })
);

connectionsRouter.get(
  '/:id/assets',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const connection = await Connection.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!connection) return res.status(404).json({ error: 'Connection not found' });

    try {
      const assets = await getAdapter(connection.connector).listAssets({
        connector: connection.connector,
        accessToken: decryptSecret(connection.accessTokenEncrypted)
      });

      connection.status = 'active';
      connection.statusDetail = '';
      connection.lastCheckedAt = new Date();
      await connection.save();

      // Tokens are never returned to the browser; the selection step reads
      // them again server-side from the stored connection.
      res.json({ assets: assets.map(({ token, ...asset }) => asset) });
    } catch (error) {
      // Listing assets is also the health check: if the platform refuses the
      // token, the connection is what's broken, and saying so beats an error
      // that looks like a network blip.
      connection.status = 'error';
      connection.statusDetail = error.message;
      connection.lastCheckedAt = new Date();
      await connection.save();

      res.status(502).json({ error: error.message });
    }
  })
);

/**
 * Turns a chosen asset into something the rest of CIF already understands.
 *
 * The send path, templates, webhooks, the inbox and flows all work in terms of
 * Provider + Credential. Rather than teach each of them about connections, a
 * selected asset produces exactly those — so a connected Page is sendable the
 * moment its provider type is implemented, with nothing else changing.
 */
connectionsRouter.post(
  '/:id/assets',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const connection = await Connection.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!connection) return res.status(404).json({ error: 'Connection not found' });

    const { assetId } = req.body ?? {};
    if (!assetId) return res.status(400).json({ error: 'assetId is required' });

    const connector = getConnector(connection.connector);
    if (!connector.sendImplemented) {
      return res.status(400).json({
        error: `${connector.label} can be connected, but sending through it isn't built yet. The connection is saved and its ${connector.asset.plural} are readable.`
      });
    }

    const assets = await getAdapter(connection.connector).listAssets({
      connector: connection.connector,
      accessToken: decryptSecret(connection.accessTokenEncrypted)
    });

    const asset = assets.find((candidate) => String(candidate.id) === String(assetId));
    if (!asset) return res.status(404).json({ error: `That ${connector.asset.label} is not available on this connection` });

    const provider = await Provider.findOneAndUpdate(
      { organizationId: connection.organizationId, type: connector.messageProviderType, name: asset.name },
      { organizationId: connection.organizationId, type: connector.messageProviderType, name: asset.name },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // A Page acts with its own token, not the user's, where the platform
    // issues one.
    const token = asset.token ?? decryptSecret(connection.accessTokenEncrypted);

    const credential = await Credential.findOneAndUpdate(
      { organizationId: connection.organizationId, providerId: provider._id },
      {
        organizationId: connection.organizationId,
        providerId: provider._id,
        config: { externalAssetId: asset.id, connectionId: connection.id },
        secrets: { accessToken: encryptSecret(token) },
        secretPreviews: { accessToken: `••••${String(token).slice(-4)}` }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    recordAudit(req, {
      action: 'connection.select_asset',
      entityType: 'connection',
      entityId: connection.id,
      summary: `Connected the "${asset.name}" ${connector.asset.label} on ${connector.label}`
    });

    res.status(201).json({ credentialId: credential.id, providerId: provider.id, asset: { id: asset.id, name: asset.name } });
  })
);

/**
 * Connects a simulated account, so the channel can be shown working before its
 * real integration is approved. Everything downstream is the genuine article —
 * only the call to the platform is absent.
 */
connectionsRouter.post(
  '/:connector/demo',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    try {
      getConnector(req.params.connector);
    } catch {
      return res.status(404).json({ error: 'Unknown connector' });
    }

    try {
      const { connection, credential } = await createDemoConnection({
        organizationId: req.session.organizationId,
        connectorKey: req.params.connector,
        userId: req.session.userId
      });

      recordAudit(req, {
        action: 'connection.demo',
        entityType: 'connection',
        entityId: connection.id,
        summary: `Started a ${req.params.connector} demo connection`
      });

      res.status(201).json({ ...serialize(connection), credentialId: credential.id });
    } catch (error) {
      res.status(400).json({ error: error.message });
    }
  })
);

/**
 * Drops an inbound message onto a demo channel. It travels the same road a
 * real webhook does — stored, filed into a conversation, handed to flows and
 * outbound webhooks — which is what makes the demo worth showing.
 */
connectionsRouter.post(
  '/:id/simulate',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const connection = await Connection.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!connection) return res.status(404).json({ error: 'Connection not found' });

    if (!connection.isDemo) {
      // Refusing this on a live connection is the point: fabricating a message
      // in someone's real inbox would corrupt their actual history.
      return res.status(400).json({ error: 'Messages can only be simulated on a demo connection.' });
    }

    const providerType = getConnector(connection.connector).messageProviderType;
    const credential = await Credential.findOne({
      organizationId: req.session.organizationId,
      'config.connectionId': connection.id
    });
    if (!credential) return res.status(400).json({ error: 'This demo connection has no channel set up.' });

    const { message, conversation } = await simulateInbound({
      organizationId: req.session.organizationId,
      credential,
      providerType,
      from: req.body?.from,
      text: req.body?.text
    });

    res.status(201).json({ messageId: message.id, conversationId: conversation?.id, contact: message.fromAddress });
  })
);

connectionsRouter.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const connection = await Connection.findOne({ _id: req.params.id, organizationId: req.session.organizationId });
    if (!connection) return res.status(404).json({ error: 'Connection not found' });

    await connection.deleteOne();

    recordAudit(req, {
      action: 'connection.disconnect',
      entityType: 'connection',
      entityId: connection.id,
      summary: `Disconnected ${connection.externalAccountName || connection.externalAccountId} from ${connection.connector}`
    });

    // Credentials made from it are deliberately left alone: deleting them would
    // silently break sending, and they're visible and removable on Credentials.
    res.json({ ok: true, note: 'Credentials created from this connection were kept — remove them separately if you meant to.' });
  })
);

/* ------------------------------------------------------------------ *
 * Public callback — the platform redirects the browser here. No session
 * exists; everything trusted comes from the signed state.
 * ------------------------------------------------------------------ */
export const oauthCallbackRouter = Router();

function closingPage({ ok, message, clientOrigin }) {
  const target = clientOrigin || 'http://localhost:5173';
  const status = ok ? 'connected' : 'failed';
  // Redirects back into the console rather than leaving the user on a blank
  // page belonging to the API.
  return `<!doctype html><meta charset="utf-8"><title>${ok ? 'Connected' : 'Connection failed'}</title>
<body style="font-family:system-ui;padding:2rem;max-width:32rem;margin:auto">
<h1 style="font-size:1.1rem">${ok ? 'Connected.' : 'That did not work.'}</h1>
<p style="color:#5c6472;font-size:.9rem">${message}</p>
<p><a href="${target}/connections?status=${status}">Back to CIF</a></p>
<script>setTimeout(function(){location.href=${JSON.stringify(`${target}/connections?status=${status}`)}},1200)</script>`;
}

oauthCallbackRouter.get(
  '/:connector',
  asyncHandler(async (req, res) => {
    const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
    const send = (ok, message, code = ok ? 200 : 400) =>
      res.status(code).type('html').send(closingPage({ ok, message, clientOrigin }));

    // The user pressed cancel on the platform's consent screen.
    if (req.query.error) {
      return send(false, String(req.query.error_description ?? req.query.error));
    }

    let state;
    try {
      state = decodeState(req.query.state);
    } catch (error) {
      return send(false, error.message, 400);
    }

    if (state.connector !== req.params.connector) {
      return send(false, 'This sign-in was started for a different platform.', 400);
    }

    try {
      const adapter = getAdapter(req.params.connector);
      const redirectUri = redirectUriFor(req.params.connector);

      const { accessToken, expiresAt } = await adapter.exchangeCode({ code: req.query.code, redirectUri });
      const account = await adapter.identify(accessToken);

      await Connection.findOneAndUpdate(
        { organizationId: state.organizationId, connector: req.params.connector, externalAccountId: account.id },
        {
          organizationId: state.organizationId,
          connector: req.params.connector,
          externalAccountId: account.id,
          externalAccountName: account.name,
          accessTokenEncrypted: encryptSecret(accessToken),
          expiresAt,
          scopes: getConnector(req.params.connector).scopes ?? [],
          status: 'active',
          statusDetail: '',
          lastCheckedAt: new Date(),
          connectedByUserId: state.userId
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      return send(true, `Signed in as ${account.name || account.id}. Choose which account to use back in CIF.`);
    } catch (error) {
      return send(false, error.message, 502);
    }
  })
);
