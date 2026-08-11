import 'dotenv/config';
import { createApp } from './app.js';
import { connectDb } from './db.js';

const port = Number(process.env.PORT) || 4000;
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';
const sessionSecret = process.env.SESSION_SECRET;
const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

if (!sessionSecret) {
  console.error('SESSION_SECRET is required — copy .env.example to .env and set one.');
  process.exit(1);
}
if (!process.env.CREDENTIALS_ENCRYPTION_KEY) {
  console.error('CREDENTIALS_ENCRYPTION_KEY is required — copy .env.example to .env and set one.');
  console.error('Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"');
  process.exit(1);
}

await connectDb(mongoUri);
console.log(`Connected to MongoDB at ${mongoUri}`);

const app = createApp({ sessionSecret, clientOrigin });

app.listen(port, () => {
  console.log(`CIF admin API listening on http://localhost:${port}`);
});
