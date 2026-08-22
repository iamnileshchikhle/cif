import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import GridViewOutlined from '@mui/icons-material/GridViewOutlined';
import ChatBubbleOutlineOutlined from '@mui/icons-material/ChatBubbleOutlineOutlined';
import AutoAwesomeOutlined from '@mui/icons-material/AutoAwesomeOutlined';
import LinkOutlined from '@mui/icons-material/LinkOutlined';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import SendOutlined from '@mui/icons-material/SendOutlined';
import ForumOutlined from '@mui/icons-material/ForumOutlined';
import WebhookOutlined from '@mui/icons-material/WebhookOutlined';
import AdminPanelSettingsOutlined from '@mui/icons-material/AdminPanelSettingsOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import MenuOutlined from '@mui/icons-material/MenuOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import NotificationsNoneOutlined from '@mui/icons-material/NotificationsNoneOutlined';
import { useAuth } from '../context/AuthContext.jsx';
import { useAppearance } from '../context/AppearanceContext.jsx';
import { ProfileMenu } from './ProfileMenu.jsx';
import { Footer } from './Footer.jsx';
import { HelpWidget } from './HelpWidget.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';

// Imported one icon per path rather than from the package root — the barrel
// pulls in the whole ~10k icon set, which makes the dev server crawl.
const NAV_ITEMS = [
  { to: '/', label: 'Home', Icon: GridViewOutlined, end: true },
  { to: '/inbox', label: 'Inbox', Icon: ChatBubbleOutlineOutlined },
  { to: '/dashboard', label: 'Reports', Icon: DashboardOutlined },
  { to: '/flows', label: 'Automations', Icon: AutoAwesomeOutlined },
  { to: '/channels', label: 'Channels', Icon: LinkOutlined },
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
  '/': 'Home',
  '/dashboard': 'Reports',
  '/inbox': 'Inbox',
  '/flows': 'Automations',
  '/channels': 'Channels',
  '/credentials': 'Set up a channel',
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
  const navigate = useNavigate();

  // The bell and the Inbox badge read the same number, so they can never
  // disagree about how much is waiting.
  const [unread, setUnread] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (user.isPlatformSuperadmin) return undefined;
    const read = () =>
      api
        .get('/conversations')
        .then((data) => setUnread(data.unreadTotal ?? 0))
        .catch(() => {});
    read();
    const timer = setInterval(read, 30_000);
    return () => clearInterval(timer);
  }, [user.isPlatformSuperadmin, pathname]);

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
    PAGE_TITLES[pathname] ?? (pathname.startsWith('/channels/') ? 'Account' : null) ?? productNameFallback(appearance);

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
              {to === '/inbox' && unread > 0 && <span className="nav-count">{unread}</span>}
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

          {!user.isPlatformSuperadmin && (
            <form
              className="topbar-search"
              onSubmit={(event) => {
                event.preventDefault();
                // Searching is searching conversations — the only corpus this
                // console has that a person would look through by hand.
                if (query.trim()) navigate(`/inbox?q=${encodeURIComponent(query.trim())}`);
              }}
            >
              <SearchOutlined fontSize="small" />
              <input
                type="search"
                value={query}
                placeholder="Search conversations…"
                onChange={(event) => setQuery(event.target.value)}
              />
            </form>
          )}

          {!user.isPlatformSuperadmin && (
            <button
              type="button"
              className="topbar-icon"
              onClick={() => navigate('/inbox')}
              aria-label={unread > 0 ? `${unread} unread conversations` : 'No unread conversations'}
            >
              <NotificationsNoneOutlined fontSize="small" />
              {unread > 0 && <span className="topbar-dot">{unread > 9 ? '9+' : unread}</span>}
            </button>
          )}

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
