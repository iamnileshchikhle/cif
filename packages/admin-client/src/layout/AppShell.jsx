import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useAppearance } from '../context/AppearanceContext.jsx';

// `short` is what shows in the collapsed rail — an initial rather than an icon,
// since the app has no icon set and adding one for this isn't worth a dependency.
const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', short: 'D', end: true },
  { to: '/providers', label: 'Providers', short: 'P' },
  { to: '/credentials', label: 'Credentials', short: 'C' },
  { to: '/templates', label: 'Templates', short: 'T' },
  { to: '/compose', label: 'Compose', short: 'Co' },
  { to: '/messages', label: 'Messages', short: 'M' },
  { to: '/webhooks', label: 'Webhooks', short: 'W' },
  { to: '/settings', label: 'Settings', short: 'S' }
];

const SUPERADMIN_NAV_ITEM = { to: '/platform', label: 'Platform Admin', short: 'PA' };

const STORAGE_KEY = 'cif.nav.collapsed';

export function AppShell() {
  const { user, logout } = useAuth();
  const { appearance } = useAppearance();
  const navItems = user.isPlatformSuperadmin ? [...NAV_ITEMS, SUPERADMIN_NAV_ITEM] : NAV_ITEMS;

  // Read synchronously on first render so the sidebar doesn't flash open
  // before a stored "collapsed" preference is applied.
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(collapsed));
    } catch {
      // Private browsing can reject writes; the toggle still works for this session.
    }
  }, [collapsed]);

  const productName = appearance.productName || 'CIF Admin';

  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}`}>
      <aside className="shell-nav">
        <div className="shell-logo">
          {appearance.logoUrl ? (
            <img src={appearance.logoUrl} alt="" className="shell-logo-image" />
          ) : (
            <span className="logo-mark small">{productName.charAt(0).toUpperCase()}</span>
          )}
          {!collapsed && <span className="shell-logo-text">{productName}</span>}
        </div>

        <nav>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
            >
              <span className="nav-short" aria-hidden="true">
                {item.short}
              </span>
              <span className="nav-label">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <button
          type="button"
          className="nav-toggle"
          onClick={() => setCollapsed((value) => !value)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
        >
          <span aria-hidden="true">{collapsed ? '»' : '«'}</span>
          {!collapsed && <span className="nav-label">Collapse</span>}
        </button>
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
