import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

// One account, gathered. The same facts already exist on Credentials, Messages,
// Inbox and Flows — but answering "is Instagram healthy?" meant visiting four
// screens and doing the joining in your head.

function Stat({ label, value, hint, tone }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{label}</div>
      <div className={`stat-value${tone ? ` ${tone}` : ''}`}>{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function ConnectionProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get(`/connections/${id}/profile`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [id]);

  useEffect(load, [load]);

  if (error && !data) return <p className="form-error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const { connection, connector, channels, activity, flows } = data;

  async function simulate() {
    setError(null);
    setBusy(true);
    try {
      const result = await api.post(`/connections/${connection.id}/simulate`, {});
      setNotice(`A message from ${result.contact} just arrived — it's in the Inbox.`);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setError(null);
    setBusy(true);
    try {
      await api.del(`/connections/${connection.id}`);
      navigate('/connections');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const deliveryRate = activity.sent > 0 ? Math.round(((activity.sent - activity.failed) / activity.sent) * 100) : null;

  return (
    <div>
      <div className="toolbar">
        <Link className="btn link" to="/connections">
          ← All connections
        </Link>
      </div>

      {error && <p className="form-error">{error}</p>}
      {notice && <p className="form-success">{notice}</p>}

      <header className="profile-header">
        <span className="avatar xl">{connector.label.slice(0, 2).toUpperCase()}</span>
        <div>
          <div className="profile-header-name">{connection.externalAccountName || connection.externalAccountId}</div>
          <div className="muted">{connector.label}</div>
          <div className="profile-header-meta">
            {connection.isDemo ? (
              <span className="pill warning">demo</span>
            ) : connection.status === 'active' ? (
              <span className="pill success">connected</span>
            ) : (
              <span className="pill critical">{connection.status}</span>
            )}
            <span className="pill neutral">{connector.auth === 'oauth' ? 'signed in' : 'token'}</span>
            <span className="muted">connected {new Date(connection.createdAt).toLocaleDateString()}</span>
          </div>
        </div>
      </header>

      {connection.statusDetail && !connection.isDemo && <p className="form-error">{connection.statusDetail}</p>}

      <div className="stat-grid">
        <Stat label="Sent" value={activity.sent} hint={`${activity.sentLast30Days} in the last 30 days`} />
        <Stat label="Received" value={activity.received} hint={connector.canReceive ? 'replies captured' : 'no inbound on this channel yet'} />
        <Stat
          label="Delivery rate"
          value={deliveryRate === null ? '—' : `${deliveryRate}%`}
          hint={`${activity.failed} failed`}
          tone={deliveryRate !== null && deliveryRate < 90 ? 'critical' : undefined}
        />
        <Stat label="Conversations" value={activity.conversations} hint={activity.unread > 0 ? `${activity.unread} unread` : 'all read'} />
      </div>

      <div className="two-col">
        <div>
          <h3>What it can do</h3>
          <div className="kv-list">
            <div className="kv-row">
              <span className="k">Channel</span>
              <span className="v">{MESSAGE_CAPABILITIES[connector.channel]?.label ?? '—'}</span>
            </div>
            <div className="kv-row">
              <span className="k">Sending</span>
              <span className="v">
                {connection.isDemo ? (
                  <span className="pill warning">simulated</span>
                ) : connector.sendImplemented ? (
                  <span className="pill success">available</span>
                ) : (
                  <span className="pill neutral">not built yet</span>
                )}
              </span>
            </div>
            <div className="kv-row">
              <span className="k">Receiving replies</span>
              <span className="v">
                {connection.isDemo ? (
                  <span className="pill warning">simulated</span>
                ) : connector.canReceive ? (
                  <span className="pill success">available</span>
                ) : (
                  <span className="pill neutral">not built yet</span>
                )}
              </span>
            </div>
            <div className="kv-row">
              <span className="k">Last activity</span>
              <span className="v mono">
                {activity.lastMessageAt ? new Date(activity.lastMessageAt).toLocaleString() : 'nothing yet'}
              </span>
            </div>
            {!connection.isDemo && (
              <div className="kv-row">
                <span className="k">Token expires</span>
                <span className="v mono">
                  {connection.expiresAt ? new Date(connection.expiresAt).toLocaleDateString() : 'no stated expiry'}
                </span>
              </div>
            )}
            {connection.lastCheckedAt && (
              <div className="kv-row">
                <span className="k">Last checked</span>
                <span className="v mono">{new Date(connection.lastCheckedAt).toLocaleString()}</span>
              </div>
            )}
          </div>

          {connector.scopes.length > 0 && (
            <>
              <h3>Permissions granted</h3>
              <div className="box mono scope-list">{connector.scopes.join('\n')}</div>
            </>
          )}
        </div>

        <div>
          <h3>Lines on this account</h3>
          {channels.length === 0 && <p className="muted">No channel chosen yet — pick one from the Connections screen.</p>}

          {channels.map((channel) => (
            <div key={channel.credentialId} className="connection-row">
              <span>
                {channel.label}{' '}
                {channel.isDemo ? (
                  <span className="pill warning">demo</span>
                ) : channel.lastTestStatus === 'verified' ? (
                  <span className="pill success">verified</span>
                ) : channel.lastTestStatus === 'failed' ? (
                  <span className="pill critical">failed</span>
                ) : (
                  <span className="pill neutral">untested</span>
                )}
                {channel.externalAssetId && <div className="muted mono">{channel.externalAssetId}</div>}
              </span>
              <Link className="btn link" to="/credentials">
                Manage
              </Link>
            </div>
          ))}

          <h3>Automations watching this channel</h3>
          {flows.length === 0 && <p className="muted">No flows would run on this channel.</p>}

          {flows.map((flow) => (
            <div key={flow.id} className="connection-row">
              <span>
                {flow.name}{' '}
                {flow.enabled ? <span className="pill success">live</span> : <span className="pill neutral">off</span>}
                {!flow.scoped && <span className="muted"> · every channel</span>}
              </span>
              <Link className="btn link" to="/flows">
                Open
              </Link>
            </div>
          ))}

          <h3>Actions</h3>
          <div className="inline-form">
            <Link className="btn" to={`/inbox?channel=${connector.channel ?? ''}`}>
              Open conversations
            </Link>
            {isAdmin && connection.isDemo && (
              <button type="button" className="btn" onClick={simulate} disabled={busy}>
                Simulate a message
              </button>
            )}
            {isAdmin && (
              <button type="button" className="btn link danger" onClick={disconnect} disabled={busy}>
                Disconnect
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
