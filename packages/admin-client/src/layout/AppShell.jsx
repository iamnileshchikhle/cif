import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useAppearance } from '../context/AppearanceContext.jsx';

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

const SUPERADMIN_NAV_ITEM = { to: '/platform', label: 'Platform Admin' };

export function AppShell() {
  const { user, logout } = useAuth();
  const { appearance } = useAppearance();
  const navItems = user.isPlatformSuperadmin ? [...NAV_ITEMS, SUPERADMIN_NAV_ITEM] : NAV_ITEMS;

  return (
    <div className="shell">
      <aside className="shell-nav">
        <div className="shell-logo">
          {appearance.logoUrl ? (
            <img src={appearance.logoUrl} alt="" className="shell-logo-image" />
          ) : (
            <span className="logo-mark small">{(appearance.productName || 'C').charAt(0).toUpperCase()}</span>
          )}
          <span>{appearance.productName || 'CIF Admin'}</span>
        </div>
        <nav>
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="shell-main">
        <header className="shell-topbar">
          <span className="shell-user">
            {user.email}{' '}
            {user.isPlatformSuperadmin ? (
              <span className="pill warning">superadmin</span>
            ) : (
              <span className="pill neutral">{user.role}</span>
            )}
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
