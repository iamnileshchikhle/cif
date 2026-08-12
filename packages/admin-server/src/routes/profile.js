import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { Organization } from '../models/Organization.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { recordAudit } from '../lib/audit.js';

export const profileRouter = Router();

// Self-service: any signed-in user manages their own account here, whatever
// their role. Managing *other* people stays under /api/users (admin only).
profileRouter.use(requireAuth);

function serialize(user, organization) {
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? '',
    role: user.role,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    organization: organization ? { id: organization.id, name: organization.name } : null
  };
}

profileRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.session.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const organization = user.organizationId ? await Organization.findById(user.organizationId) : null;
    res.json(serialize(user, organization));
  })
);

profileRouter.patch(
  '/',
  asyncHandler(async (req, res) => {
    const { name } = req.body ?? {};

    const user = await User.findById(req.session.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Deliberately not editable here: email (it's the login identifier) and
    // role (self-promotion would defeat the whole permission model).
    if (name !== undefined) {
      user.name = String(name).trim();
    }

    await user.save();
    req.session.name = user.name;

    const organization = user.organizationId ? await Organization.findById(user.organizationId) : null;
    res.json(serialize(user, organization));
  })
);

profileRouter.post(
  '/password',
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword are required' });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' });
    }

    const user = await User.findById(req.session.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Requiring the current password means a hijacked session still can't
    // lock the real owner out of their account.
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return res.status(400).json({ error: 'Your current password is not correct' });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    await user.save();

    recordAudit(req, { action: 'user.password_change', entityType: 'user', entityId: user.id, summary: 'Changed their own password' });

    res.json({ ok: true });
  })
);
