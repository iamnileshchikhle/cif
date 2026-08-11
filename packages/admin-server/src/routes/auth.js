import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const authRouter = Router();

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

  req.session.regenerate((error) => {
    if (error) {
      return res.status(500).json({ error: 'Could not start session' });
    }

    req.session.userId = user.id;
    req.session.email = user.email;
    req.session.role = user.role;

    res.json({ id: user.id, email: user.email, role: user.role });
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
  res.json({ id: req.session.userId, email: req.session.email, role: req.session.role });
});
