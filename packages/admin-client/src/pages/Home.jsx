import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AddIcon from '@mui/icons-material/Add';
import { ChannelTile, brandOf } from '../components/ChannelTile.jsx';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

// A launcher, like a phone home screen: the channels you have, as icons you
// tap. Nothing opens until you pick one — no dashboard of numbers to read
// first, no vocabulary to learn. Tapping a channel goes straight to its
// conversations if it has any, and to its setup if it doesn't.

export function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [state, setState] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([
      api.get('/connections'),
      api.get('/credentials').catch(() => []),
      api.get('/conversations').catch(() => ({ conversations: [] }))
    ])
      .then(([connections, credentials, inbox]) => setState({ connections, credentials, inbox }))
      .catch((err) => setError(err.message));
  }, []);

  if (error) return <p className="form-error">{error}</p>;
  if (!state) return <p className="muted">Loading…</p>;

  const { connections, credentials, inbox } = state;

  // One tile per channel this organization actually has, however it was set
  // up — a sign-in and a pasted token are the same thing to the person here.
  const channels = new Map();

  for (const credential of credentials) {
    const entry = channels.get(credential.providerType) ?? { key: credential.providerType, unread: 0, waiting: 0, demo: false };
    entry.demo = entry.demo || Boolean(credential.config?.demo);
    channels.set(credential.providerType, entry);
  }

  for (const connection of connections.connections ?? []) {
    const key = connection.connector;
    const entry = channels.get(key) ?? { key, unread: 0, waiting: 0, demo: false };
    entry.demo = entry.demo || connection.isDemo;
    entry.broken = entry.broken || (connection.status !== 'active' && !connection.isDemo);
    channels.set(key, entry);
  }

  for (const conversation of inbox.conversations ?? []) {
    const entry = channels.get(conversation.providerType);
    if (!entry) continue;
    entry.unread += conversation.unreadCount;
    entry.waiting += conversation.unreadCount > 0 ? 1 : 0;
  }

  const tiles = [...channels.values()].sort((a, b) => b.unread - a.unread);
  const totalUnread = tiles.reduce((sum, tile) => sum + tile.unread, 0);

  function open(channel) {
    // The conversations are the point of a channel, so that's where a tap
    // lands — unless there are none yet, when setup is the only useful place.
    const hasConversations = (inbox.conversations ?? []).some((c) => c.providerType === channel.key);
    navigate(hasConversations ? `/inbox?channel=${channel.key}` : '/channels');
  }

  return (
    <div className="home">
      <div className="home-greeting">
        <h2>Hello{user.name ? `, ${user.name.split(' ')[0]}` : ''}</h2>
        <p className="muted">
          {totalUnread > 0
            ? `${totalUnread} ${totalUnread === 1 ? 'person is' : 'people are'} waiting for a reply.`
            : tiles.length > 0
              ? 'Nothing waiting. Tap a channel to look through its conversations.'
              : 'Add a channel to start talking to your customers.'}
        </p>
      </div>

      <div className="launcher">
        {tiles.map((tile) => (
          <button key={tile.key} type="button" className="launch" onClick={() => open(tile)}>
            <span className="launch-icon">
              <ChannelTile channel={tile.key} size="app" />
              {tile.unread > 0 && <span className="launch-badge">{tile.unread}</span>}
            </span>
            <span className="launch-label">{brandOf(tile.key).label}</span>
            <span className="launch-sub">
              {tile.broken ? (
                <span className="pill critical">reconnect</span>
              ) : tile.demo ? (
                <span className="pill warning">demo</span>
              ) : tile.waiting > 0 ? (
                `${tile.waiting} waiting`
              ) : (
                'up to date'
              )}
            </span>
          </button>
        ))}

        <button type="button" className="launch" onClick={() => navigate('/channels')}>
          <span className="launch-icon">
            <span className="tile app add-tile">
              <AddIcon className="tile-mark" />
            </span>
          </span>
          <span className="launch-label">Add</span>
          <span className="launch-sub">a channel</span>
        </button>
      </div>
    </div>
  );
}
