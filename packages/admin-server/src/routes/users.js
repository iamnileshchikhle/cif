import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { requireRole } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const usersRouter = Router();

usersRouter.use(requireRole('admin'));

usersRouter.get('/', asyncHandler(async (req, res) => {
  const users = await User.find().select('email role lastLoginAt createdAt').sort({ createdAt: 1 });
  res.json(users);
}));

usersRouter.post('/', asyncHandler(async (req, res) => {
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
    const user = await User.create({ email: email.toLowerCase().trim(), passwordHash, role });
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

  const user = await User.findByIdAndDelete(req.params.id);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  res.status(204).end();
}));
