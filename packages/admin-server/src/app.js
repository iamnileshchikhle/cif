import express from 'express';
import cors from 'cors';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { credentialsRouter } from './routes/credentials.js';
import { templatesRouter } from './routes/templates.js';
import { plansRouter } from './routes/plans.js';
import { billingRouter } from './routes/billing.js';
import { messagesRouter } from './routes/messages.js';
import { conversationsRouter } from './routes/conversations.js';
import { flowsRouter } from './routes/flows.js';
import { connectionsRouter, oauthCallbackRouter } from './routes/connections.js';
import { webhooksRouter, webhookReceiverRouter } from './routes/webhooks.js';
import { webhookEndpointsRouter } from './routes/webhookEndpoints.js';
import { platformRouter } from './routes/platform.js';
import { apiKeysRouter } from './routes/apiKeys.js';
import { dashboardRouter } from './routes/dashboard.js';
import { settingsRouter } from './routes/settings.js';
import { profileRouter } from './routes/profile.js';
import { blockIfSuspended } from './lib/entitlements.js';
import { apiKeyAuth, isApiKeyRequest } from './middleware/apiKeyAuth.js';

export function createApp({ sessionSecret, clientOrigin }) {
  const app = express();

  app.use(cors({ origin: clientOrigin, credentials: true }));
  app.use(express.json());
  // Twilio posts webhooks as application/x-www-form-urlencoded, not JSON —
  // without this its delivery receipts arrive as an empty body.
  app.use(express.urlencoded({ extended: false }));

  const sessionMiddleware = session({
    name: 'cif.sid',
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    // Reuses the existing Mongoose connection instead of opening a second
    // MongoClient — otherwise it dangles and keeps the process alive.
    store: MongoStore.create({ client: mongoose.connection.getClient(), collectionName: 'sessions' }),
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 24 * 7
    }
  });

  // API-key callers are stateless — running express-session for them would
  // write a throwaway session document on every request.
  app.use((req, res, next) => (isApiKeyRequest(req) ? next() : sessionMiddleware(req, res, next)));
  app.use(apiKeyAuth);

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRouter);
  app.use('/api/users', blockIfSuspended, usersRouter);
  app.use('/api/credentials', blockIfSuspended, credentialsRouter);
  app.use('/api/templates', blockIfSuspended, templatesRouter);
  app.use('/api/messages', blockIfSuspended, messagesRouter);
  app.use('/api/conversations', blockIfSuspended, conversationsRouter);
  app.use('/api/flows', blockIfSuspended, flowsRouter);
  app.use('/api/connections', blockIfSuspended, connectionsRouter);
  app.use('/api/webhooks', blockIfSuspended, webhooksRouter);
  // The outbound half: where this organization wants its events pushed.
  app.use('/api/webhook-endpoints', blockIfSuspended, webhookEndpointsRouter);

  // Public — providers call this with no session. Deliberately outside the
  // /api namespace and its auth guards; it authenticates via the credential
  // id in the path plus the provider's own verify token.
  app.use('/webhooks', webhookReceiverRouter);
  // Also public, and for the same reason: the platform redirects the user's
  // browser here after they sign in, with no session attached. What we trust
  // comes from the signed state, not from the request.
  app.use('/oauth/callback', oauthCallbackRouter);
  app.use('/api/plans', plansRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/platform', platformRouter);
  app.use('/api/api-keys', blockIfSuspended, apiKeysRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/settings', blockIfSuspended, settingsRouter);
  // Not org-scoped: a superadmin has no organization but still has a profile.
  app.use('/api/profile', profileRouter);

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
