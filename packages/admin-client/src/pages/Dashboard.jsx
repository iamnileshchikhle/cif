import { useEffect, useState } from 'react';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

function StatTile({ label, value, tone, hint }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className={`stat-value${tone ? ` ${tone}` : ''}`}>{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

function relativeTime(date) {
  const seconds = Math.floor((Date.now() - new Date(date)) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function Dashboard() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api
      .get('/dashboard')
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);

  if (error) {
    return (
      <div>
        <h2>Dashboard</h2>
        <p className="form-error">{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div>
        <h2>Dashboard</h2>
        <p className="muted">Loading…</p>
      </div>
    );
  }

  const { stats, usage, credentialHealth, activity } = data;
  const usagePercent =
    usage.messageLimit === null || usage.messageLimit === 0
      ? null
      : Math.min(100, Math.round((usage.messagesThisMonth / usage.messageLimit) * 100));

  return (
    <div>
      <h2>Dashboard</h2>
      <p className="muted">
        Signed in as {user.email}
        {usage.planName ? ` · ${usage.planName} plan` : ''}
        {usage.subscriptionStatus === 'trialing' && usage.trialEndsAt
          ? ` · trial ends ${new Date(usage.trialEndsAt).toLocaleDateString()}`
          : ''}
      </p>

      <div className="stat-row">
        <StatTile label="Sent (24h)" value={stats.sent24h} tone={stats.sent24h > 0 ? 'success' : undefined} />
        <StatTile label="Failed (24h)" value={stats.failed24h} tone={stats.failed24h > 0 ? 'critical' : undefined} />
        <StatTile
          label="Delivery rate"
          value={stats.deliveryRate === null ? '—' : `${stats.deliveryRate}%`}
          tone={stats.deliveryRate !== null && stats.deliveryRate < 90 ? 'critical' : 'success'}
          hint={stats.deliveryRate === null ? 'no sends in the last 24h' : undefined}
        />
        <StatTile
          label="Credentials"
          value={`${stats.verifiedCredentials} / ${stats.credentials}`}
          hint="verified / total"
        />
      </div>

      <div className="two-col">
        <div>
          <h3>Usage this month</h3>
          {usage.messageLimit === null ? (
            <p className="muted">
              {usage.messagesThisMonth.toLocaleString()} messages sent — no limit on the {usage.planName ?? 'current'} plan.
            </p>
          ) : (
            <>
              <div className="usage-bar">
                <div
                  className={`usage-fill${usagePercent >= 90 ? ' critical' : ''}`}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>
              <p className="muted">
                {usage.messagesThisMonth.toLocaleString()} of {usage.messageLimit.toLocaleString()} messages ({usagePercent}%)
              </p>
            </>
          )}

          <h3>Credential health</h3>
          {credentialHealth.length === 0 ? (
            <p className="muted">No credentials yet — add one on the Credentials screen.</p>
          ) : (
            <table className="data">
              <tbody>
                {credentialHealth.map((credential) => (
                  <tr key={credential.id}>
                    <td>{credential.label}</td>
                    <td>{MESSAGE_CAPABILITIES[credential.providerType]?.label ?? credential.providerType}</td>
                    <td>
                      {credential.lastTestStatus === 'verified' && <span className="pill success">Verified</span>}
                      {credential.lastTestStatus === 'failed' && <span className="pill critical">Failed</span>}
                      {!credential.lastTestStatus && <span className="pill neutral">Untested</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div>
          <h3>Recent activity</h3>
          {activity.length === 0 ? (
            <p className="muted">Nothing yet. Send a message from Compose and it will show up here.</p>
          ) : (
            <ul className="activity-feed">
              {activity.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                  <span className={`pill ${item.status === 'failed' ? 'critical' : 'neutral'}`}>
                    {item.kind === 'webhook' ? `webhook:${item.status}` : item.status}
                  </span>
                  <span className="activity-text">
                    {item.kind === 'message'
                      ? `${item.direction === 'outbound' ? '→' : '←'} ${item.address ?? 'unknown'} (${
                          MESSAGE_CAPABILITIES[item.providerType]?.label ?? item.providerType
                        })`
                      : `${MESSAGE_CAPABILITIES[item.providerType]?.label ?? item.providerType} ${
                          item.matched ? 'linked to a message' : 'unmatched'
                        }`}
                  </span>
                  <span className="activity-when">{relativeTime(item.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
