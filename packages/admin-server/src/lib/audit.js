import { AuditLog } from '../models/AuditLog.js';

// Fire-and-forget: an audit write must never break or slow the action it's
// recording. Failures are logged, not thrown.
export function recordAudit(req, { action, entityType, entityId, summary }) {
  if (!req.session?.organizationId) return;

  AuditLog.create({
    organizationId: req.session.organizationId,
    userId: req.session.userId,
    actorEmail: req.session.email,
    viaApiKey: Boolean(req.session.viaApiKey),
    action,
    entityType,
    entityId: entityId ? String(entityId) : undefined,
    summary
  }).catch((error) => {
    console.error('audit write failed:', error.message);
  });
}
