export function requireAuth(req, res, next) {
  if (!req.session?.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
}

export function requireRole(role) {
  return (req, res, next) => {
    if (!req.session?.userId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    if (req.session.role !== role) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

// Guards org-scoped routes. Platform superadmins have no organizationId (they
// operate across all of them via the separate Platform Admin area) and must
// not fall through into a query like `{ organizationId: undefined }`, which
// Mongo would happily match against documents missing that field entirely.
export function requireOrg(req, res, next) {
  if (!req.session?.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (!req.session.organizationId) {
    return res.status(403).json({ error: 'This account is not attached to an organization' });
  }
  next();
}

// Platform superadmins operate across all organizations — this is the gate
// for the Platform Admin area, deliberately separate from an org's own
// admin/viewer roles.
export function requireSuperadmin(req, res, next) {
  if (!req.session?.userId) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  if (!req.session.isPlatformSuperadmin) {
    return res.status(403).json({ error: 'Platform superadmin access required' });
  }
  next();
}
