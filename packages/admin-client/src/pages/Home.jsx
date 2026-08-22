import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AddIcon from '@mui/icons-material/Add';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutlineOutlined';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutlined';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import WarningAmberOutlined from '@mui/icons-material/WarningAmberOutlined';
import PeopleOutline from '@mui/icons-material/PeopleOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import { ChannelTile, brandOf } from '../components/ChannelTile.jsx';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

// Home answers two questions before anything else: is anything waiting for me,
// and are my channels healthy. Everything below the summary is one card per
// channel — the thing a person came here to open.

const EXPIRY_WARNING_DAYS = 30;

function Summary({ tone, Icon, label, value, action, to }) {
  return (
    <div className={`summary ${tone}`}>
      <span className="summary-icon">
        <Icon fontSize="small" />
      </span>
      <div className="summary-body">
        <span className="summary-label">{label}</span>
        <span className="summary-value">{value}</span>
      </div>
      <Link className="summary-action" to={to}>
        {action} <span aria-hidden="true">→</span>
      </Link>
    </div>
  );
}

export function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const [menuFor, setMenuFor] = useState(null);

  const load = useCallback(() => {
    Promise.all([
      api.get('/connections'),
      api.get('/credentials').catch(() => []),
      api.get('/conversations').catch(() => ({ conversations: [] }))
    ])
      .then(([connections, credentials, inbox]) => setState({ connections, credentials, inbox }))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    if (!menuFor) return undefined;
    const close = () => setMenuFor(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuFor]);

  // One card per channel this organization has, however it was set up — a
  // sign-in and a pasted token are the same thing to the person looking.
  const channels = useMemo(() => {
    if (!state) return [];
    const { connections, credentials, inbox } = state;
    const map = new Map();

    const entry = (key) => {
      if (!map.has(key)) {
        map.set(key, { key, unread: 0, waiting: 0, demo: false, broken: false, account: '', expiresAt: null });
      }
      return map.get(key);
    };

    for (const credential of credentials) {
      const item = entry(credential.providerType);
      item.demo = item.demo || Boolean(credential.config?.demo);
      item.broken = item.broken || credential.lastTestStatus === 'failed';
      item.account = item.account || credential.label;
    }

    for (const connection of connections.connections ?? []) {
      const item = entry(connection.connector);
      item.demo = item.demo || connection.isDemo;
      item.broken = item.broken || (connection.status !== 'active' && !connection.isDemo);
      item.account = connection.externalAccountName || item.account;
      item.expiresAt = connection.expiresAt ?? item.expiresAt;
    }

    for (const conversation of inbox.conversations ?? []) {
      const item = map.get(conversation.providerType);
      if (!item) continue;
      item.unread += conversation.unreadCount;
      item.waiting += conversation.unreadCount > 0 ? 1 : 0;
      item.hasConversations = true;
    }

    return [...map.values()].sort((a, b) => b.unread - a.unread);
  }, [state]);

  if (error) return <p className="form-error">{error}</p>;
  if (!state) return <p className="muted">Loading…</p>;

  const totalUnread = channels.reduce((sum, channel) => sum + channel.unread, 0);
  const totalConnectors = state.connections.connectors?.length ?? 0;

  const expiringSoon = channels.filter((channel) => {
    if (!channel.expiresAt) return false;
    const days = (new Date(channel.expiresAt) - Date.now()) / 86_400_000;
    return days > 0 && days <= EXPIRY_WARNING_DAYS;
  }).length;

  const needsAction = channels.filter((channel) => channel.broken).length;

  const visible = channels.filter((channel) => {
    if (onlyWaiting && channel.unread === 0) return false;
    if (!search.trim()) return true;
    return brandOf(channel.key).label.toLowerCase().includes(search.trim().toLowerCase());
  });

  function open(channel) {
    // The conversations are the point of a channel, so that's where a tap
    // lands — unless there are none yet, when setup is the only useful place.
    navigate(channel.hasConversations ? `/inbox?channel=${channel.key}` : '/channels');
  }

  return (
    <div className="home">
      <div className="home-head">
        <div>
          <h2>
            Hello{user.name ? `, ${user.name.split(' ')[0]}` : ''} <span aria-hidden="true">👋</span>
          </h2>
          <p className="muted">
            {totalUnread > 0
              ? `${totalUnread} ${totalUnread === 1 ? 'person is' : 'people are'} waiting for a reply.`
              : 'Nothing is waiting for a reply.'}
          </p>
        </div>
        <Link className="btn primary" to="/channels">
          <AddIcon fontSize="small" /> Add channel
        </Link>
      </div>

      <div className="summary-row">
        <Summary tone="info" Icon={ChatBubbleOutline} label="Unread messages" value={totalUnread} action="View inbox" to="/inbox" />
        <Summary
          tone="good"
          Icon={CheckCircleOutline}
          label="Channels connected"
          value={`${channels.length} / ${totalConnectors}`}
          action="View all channels"
          to="/channels"
        />
        <Summary tone="warn" Icon={ScheduleOutlined} label="Expiring soon" value={expiringSoon} action="View details" to="/channels" />
        <Summary tone="bad" Icon={WarningAmberOutlined} label="Action required" value={needsAction} action="View now" to="/channels" />
      </div>

      <div className="home-section">
        <div>
          <h3>Your channels</h3>
          <p className="muted">Connect and manage your communication channels in one place.</p>
        </div>
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className={`chip${onlyWaiting ? ' active' : ''}`}
            onClick={() => setOnlyWaiting((value) => !value)}
          >
            Waiting for a reply
          </button>
          <label className="search-box">
            <SearchOutlined fontSize="small" />
            <input
              type="search"
              placeholder="Search channels"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="channel-grid">
        {visible.map((channel) => (
          <div key={channel.key} className={`channel-card${channel.broken ? ' attention' : ''}`}>
            <button type="button" className="channel-open" onClick={() => open(channel)}>
              <ChannelTile channel={channel.key} size="card" />
              <span className="channel-meta">
                <span className="channel-name">{brandOf(channel.key).label}</span>
                <span className="channel-state">
                  {channel.broken ? (
                    <span className="pill critical">Reconnect</span>
                  ) : channel.demo ? (
                    <span className="pill warning">Demo</span>
                  ) : channel.waiting > 0 ? (
                    <span className="pill neutral">{channel.waiting} waiting</span>
                  ) : (
                    <span className="pill success">Connected</span>
                  )}
                </span>
              </span>
              {channel.unread > 0 && <span className="channel-badge">{channel.unread}</span>}
            </button>

            <div className="channel-foot">
              <span className="muted">
                <PeopleOutline fontSize="inherit" /> {channel.account || 'Not set up'}
              </span>
              <button
                type="button"
                className="kebab"
                aria-label={`${brandOf(channel.key).label} actions`}
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuFor(menuFor === channel.key ? null : channel.key);
                }}
              >
                ⋯
              </button>
            </div>

            {menuFor === channel.key && (
              <div className="menu" onClick={(event) => event.stopPropagation()}>
                <button type="button" onClick={() => navigate(`/inbox?channel=${channel.key}`)}>
                  Open conversations
                </button>
                <button type="button" onClick={() => navigate('/channels')}>
                  Manage channel
                </button>
                <button type="button" onClick={() => navigate('/compose')}>
                  Send a message
                </button>
              </div>
            )}
          </div>
        ))}

        <Link className="channel-card add" to="/channels">
          <span className="add-circle">
            <AddIcon />
          </span>
          <span className="channel-name">Add channel</span>
          <span className="muted">Connect a new channel</span>
        </Link>
      </div>

      {visible.length === 0 && <p className="muted">No channels match that.</p>}

      <div className="home-note">
        <span className="summary-icon info">
          <InfoOutlined fontSize="small" />
        </span>
        <p>
          Manage every channel in one place and never miss a message. <Link to="/channels">Learn more about channels →</Link>
        </p>
      </div>
    </div>
  );
}
