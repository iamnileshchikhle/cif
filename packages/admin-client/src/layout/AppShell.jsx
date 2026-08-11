import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/providers', label: 'Providers' },
  { to: '/credentials', label: 'Credentials' },
  { to: '/templates', label: 'Templates' },
  { to: '/compose', label: 'Compose' },
  { to: '/messages', label: 'Messages' },
  { to: '/webhooks', label: 'Webhooks' },
  { to: '/settings', label: 'Settings' }
];

export function AppShell() {
  const { user, logout } = useAuth();

  return (
    <div className="shell">
      <aside className="shell-nav">
        <div className="shell-logo">
          <span className="logo-mark small">C</span>
          <span>CIF Admin</span>
        </div>
        <nav>
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="shell-main">
        <header className="shell-topbar">
          <span className="shell-user">
            {user.email} <span className="pill neutral">{user.role}</span>
          </span>
          <button type="button" className="btn" onClick={logout}>
            Sign out
          </button>
        </header>
        <main className="shell-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
