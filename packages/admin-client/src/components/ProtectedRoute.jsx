import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export function ProtectedRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="full-screen-status">Loading…</div>;
  }

  if (!user) {
    return <Navigate to="/login" state={{ next: location.pathname }} replace />;
  }

  // A superadmin has no organization, so the org-scoped screens can only show
  // an error. Send them to the areas that do apply to them: platform admin, and
  // their own profile, which isn't org-scoped.
  const SUPERADMIN_PATHS = ['/platform', '/profile'];
  if (user.isPlatformSuperadmin && !SUPERADMIN_PATHS.includes(location.pathname)) {
    return <Navigate to="/platform" replace />;
  }

  return <Outlet />;
}
