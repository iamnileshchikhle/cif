import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDb } from '../src/db.js';
import { User } from '../src/models/User.js';

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

const email = readArg('--email') || process.env.ADMIN_EMAIL;
const password = readArg('--password') || process.env.ADMIN_PASSWORD;
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/cif-admin';

if (!email || !password) {
  console.error('Usage: npm run create-admin -- --email you@example.com --password "at-least-8-chars"');
  console.error('(or set ADMIN_EMAIL / ADMIN_PASSWORD in the environment)');
  process.exit(1);
}

if (password.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}

await connectDb(mongoUri);

const passwordHash = await bcrypt.hash(password, 10);
const normalizedEmail = email.toLowerCase().trim();

const user = await User.findOneAndUpdate(
  { email: normalizedEmail },
  { email: normalizedEmail, passwordHash, role: 'admin' },
  { upsert: true, new: true }
);

console.log(`Admin user ready: ${user.email} (${user._id})`);

await mongoose.disconnect();
