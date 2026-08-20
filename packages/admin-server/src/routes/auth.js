import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { Organization } from '../models/Organization.js';
import { Plan } from '../models/Plan.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const authRouter = Router();

const TRIAL_DAYS = 14;

function startSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);

      req.session.userId = user.id;
      req.session.email = user.email;
      req.session.name = user.name ?? '';
      req.session.role = user.role;
      req.session.organizationId = user.organizationId ? user.organizationId.toString() : null;
      req.session.isPlatformSuperadmin = user.isPlatformSuperadmin;

      // Persist before responding. express-session otherwise saves during
      // res.end(), so the client could receive its cookie and fire the next
      // request before the session exists in Mongo — a spurious 401 right
      // after a successful login.
      req.session.save((saveError) => (saveError ? reject(saveError) : resolve()));
    });
  });
}

authRouter.post('/signup', asyncHandler(async (req, res) => {
  const { orgName, email, password, planKey = 'demo' } = req.body ?? {};

  if (!orgName || !email || !password) {
    return res.status(400).json({ error: 'orgName, email, and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const plan = await Plan.findOne({ key: planKey });
  if (!plan) {
    return res.status(400).json({ error: `Unknown plan: ${planKey}` });
  }

  const organization = await Organization.create({
    name: orgName,
    planId: plan.id,
    subscriptionStatus: 'trialing',
    trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000)
  });

  const passwordHash = await bcrypt.hash(password, 10);

  let user;
  try {
    user = await User.create({
      email: email.toLowerCase().trim(),
      passwordHash,
      role: 'admin',
      organizationId: organization.id
    });
  } catch (error) {
    await Organization.findByIdAndDelete(organization.id);
    if (error.code === 11000) {
      return res.status(409).json({ error: 'A user with that email already exists' });
    }
    throw error;
  }

  user.lastLoginAt = new Date();
  await user.save();
  await startSession(req, user);

  res.status(201).json({
    id: user.id,
    email: user.email,
    name: user.name ?? '',
    role: user.role,
    organizationId: req.session.organizationId,
    isPlatformSuperadmin: user.isPlatformSuperadmin
  });
}));

authRouter.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body ?? {};

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const user = await User.findOne({ email: email.toLowerCase().trim() });
  const passwordMatches = user ? await bcrypt.compare(password, user.passwordHash) : false;

  if (!user || !passwordMatches) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  user.lastLoginAt = new Date();
  await user.save();
  await startSession(req, user);

  res.json({
    id: user.id,
    email: user.email,
    name: user.name ?? '',
    role: user.role,
    organizationId: req.session.organizationId,
    isPlatformSuperadmin: user.isPlatformSuperadmin
  });
}));

authRouter.post('/logout', requireAuth, (req, res) => {
  req.session.destroy((error) => {
    if (error) {
      return res.status(500).json({ error: 'Could not end session' });
    }
    res.clearCookie('connect.sid');
    res.status(204).end();
  });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    id: req.session.userId,
    email: req.session.email,
    name: req.session.name ?? '',
    role: req.session.role,
    organizationId: req.session.organizationId ?? null,
    isPlatformSuperadmin: Boolean(req.session.isPlatformSuperadmin)
  });
});
