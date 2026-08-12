import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { requireRole, requireOrg } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireUserSeatAvailable } from '../lib/entitlements.js';
import { recordAudit } from '../lib/audit.js';

export const usersRouter = Router();

usersRouter.use(requireRole('admin'), requireOrg);

usersRouter.get('/', asyncHandler(async (req, res) => {
  const users = await User.find({ organizationId: req.session.organizationId })
    .select('email role lastLoginAt createdAt')
    .sort({ createdAt: 1 });
  res.json(users);
}));

usersRouter.post('/', requireUserSeatAvailable, asyncHandler(async (req, res) => {
  const { email, password, role = 'viewer' } = req.body ?? {};

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  if (!['admin', 'viewer'].includes(role)) {
    return res.status(400).json({ error: 'Role must be admin or viewer' });
  }

  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const user = await User.create({
      email: email.toLowerCase().trim(),
      passwordHash,
      role,
      organizationId: req.session.organizationId
    });
    recordAudit(req, { action: 'user.create', entityType: 'user', entityId: user.id, summary: `Added ${role} user ${user.email}` });
    res.status(201).json({ id: user.id, email: user.email, role: user.role, createdAt: user.createdAt });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'A user with that email already exists' });
    }
    throw error;
  }
}));

usersRouter.delete('/:id', asyncHandler(async (req, res) => {
  if (req.params.id === req.session.userId) {
    return res.status(400).json({ error: "You can't remove your own account" });
  }

  const user = await User.findOneAndDelete({ _id: req.params.id, organizationId: req.session.organizationId });
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  recordAudit(req, { action: 'user.delete', entityType: 'user', entityId: user.id, summary: `Removed user ${user.email}` });
  res.status(204).end();
}));
