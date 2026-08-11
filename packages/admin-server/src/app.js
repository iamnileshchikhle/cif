import express from 'express';
import cors from 'cors';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import mongoose from 'mongoose';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { credentialsRouter } from './routes/credentials.js';

export function createApp({ sessionSecret, clientOrigin }) {
  const app = express();

  app.use(cors({ origin: clientOrigin, credentials: true }));
  app.use(express.json());
  app.use(
    session({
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
    })
  );

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/credentials', credentialsRouter);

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
