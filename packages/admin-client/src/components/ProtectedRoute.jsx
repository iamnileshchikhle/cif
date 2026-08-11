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

  return <Outlet />;
}
