import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import ChatBubbleOutlineOutlined from '@mui/icons-material/ChatBubbleOutlineOutlined';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import HubOutlined from '@mui/icons-material/HubOutlined';
import LinkOutlined from '@mui/icons-material/LinkOutlined';
import VpnKeyOutlined from '@mui/icons-material/VpnKeyOutlined';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import SendOutlined from '@mui/icons-material/SendOutlined';
import ForumOutlined from '@mui/icons-material/ForumOutlined';
import WebhookOutlined from '@mui/icons-material/WebhookOutlined';
import AdminPanelSettingsOutlined from '@mui/icons-material/AdminPanelSettingsOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import MenuOutlined from '@mui/icons-material/MenuOutlined';
import { useAuth } from '../context/AuthContext.jsx';
import { useAppearance } from '../context/AppearanceContext.jsx';
import { ProfileMenu } from './ProfileMenu.jsx';
import { Footer } from './Footer.jsx';
import { HelpWidget } from './HelpWidget.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';

// Imported one icon per path rather than from the package root — the barrel
// pulls in the whole ~10k icon set, which makes the dev server crawl.
const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', Icon: DashboardOutlined, end: true },
  { to: '/inbox', label: 'Inbox', Icon: ChatBubbleOutlineOutlined },
  { to: '/flows', label: 'Automations', Icon: AutoAwesomeOutlined },
  { to: '/providers', label: 'Channel status', Icon: HubOutlined },
  { to: '/connections', label: 'Channels', Icon: LinkOutlined },
  { to: '/credentials', label: 'Accounts', Icon: VpnKeyOutlined },
  { to: '/templates', label: 'Templates', Icon: DescriptionOutlined },
  { to: '/compose', label: 'Send a message', Icon: SendOutlined },
  { to: '/messages', label: 'All activity', Icon: ForumOutlined },
  { to: '/webhooks', label: 'Event delivery', Icon: WebhookOutlined }
];

const SUPERADMIN_NAV_ITEM = { to: '/platform', label: 'Platform Admin', Icon: AdminPanelSettingsOutlined };

// Settings sits last, after Platform Admin, so the ordering doesn't change
// depending on who is signed in.
const SETTINGS_NAV_ITEM = { to: '/settings', label: 'Settings', Icon: SettingsOutlined };

const STORAGE_KEY = 'cif.nav.collapsed';

// Pages reachable from somewhere other than the sidebar still need a topbar
// heading, so titles live in their own map rather than being derived from NAV_ITEMS.
const PAGE_TITLES = {
  '/': 'Dashboard',
  '/inbox': 'Inbox',
  '/flows': 'Automations',
  '/providers': 'Channel status',
  '/connections': 'Channels',
  '/credentials': 'Accounts',
  '/templates': 'Templates',
  '/compose': 'Send a message',
  '/messages': 'All activity',
  '/webhooks': 'Event delivery',
  '/settings': 'Settings',
  '/platform': 'Platform Admin',
  '/profile': 'Your profile'
};

function productNameFallback(appearance) {
  return appearance.productName || 'CIF Admin';
}

export function AppShell() {
  const { user } = useAuth();
  const { appearance } = useAppearance();
  const { pathname } = useLocation();

  // Superadmins belong to no organization, so every org-scoped screen would
  // just show "not attached to an organization". Show them only what works.
  const navItems = user.isPlatformSuperadmin
    ? [SUPERADMIN_NAV_ITEM]
    : [...NAV_ITEMS, SETTINGS_NAV_ITEM];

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
      // Private browsing can reject writes; the toggle still works this session.
    }
  }, [collapsed]);

  // Nested routes have ids in them, so an exact-match lookup would fall back to
  // the product name on a connection profile.
  const pageTitle =
    PAGE_TITLES[pathname] ?? (pathname.startsWith('/connections/') ? 'Account' : null) ?? productNameFallback(appearance);

  const productName = appearance.productName || 'CIF Admin';

  // The drawer is closed on every navigation: leaving it open over the page
  // you just chose is the classic mobile-nav annoyance.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [pathname]);

  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}${navOpen ? ' nav-open' : ''}`}>
      <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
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
          {navItems.map(({ to, label, Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={collapsed ? label : undefined}
              className={({ isActive }) => (isActive ? 'nav-item active' : 'nav-item')}
            >
              <Icon className="nav-icon" fontSize="small" />
              <span className="nav-label">{label}</span>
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
          {collapsed ? <ChevronRight fontSize="small" /> : <ChevronLeft fontSize="small" />}
          {!collapsed && <span className="nav-label">Collapse</span>}
        </button>
      </aside>

      <div className="shell-main">
        <header className="shell-topbar">
          <button
            type="button"
            className="nav-open-btn"
            onClick={() => setNavOpen(true)}
            aria-label="Open navigation"
            aria-expanded={navOpen}
          >
            <MenuOutlined fontSize="small" />
          </button>
          <h1 className="shell-page-title">{pageTitle}</h1>
          <ProfileMenu />
        </header>
        <main className="shell-content">
          {/* Keyed on the path so navigating away from a broken screen clears
              the error, rather than leaving it stuck for the whole session. */}
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
        <Footer productName={productName} />
      </div>

      <HelpWidget />
    </div>
  );
}
