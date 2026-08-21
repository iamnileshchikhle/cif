import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

// Mirrors ManyChat's onboarding shape: pick a channel, then either sign in to
// the platform or supply a token. The important difference from the old
// Credentials screen is that the common path no longer asks anyone to find an
// access token in a developer dashboard.

export function Connections() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [selected, setSelected] = useState(null);

  const load = useCallback(() => {
    api.get('/connections').then(setData).catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  // The OAuth callback sends the browser back here with a result to report.
  useEffect(() => {
    const status = params.get('status');
    if (!status) return;

    setNotice(
      status === 'connected'
        ? 'Signed in. Choose which account CIF should use below.'
        : 'That sign-in did not complete. Nothing was connected.'
    );
    params.delete('status');
    setParams(params, { replace: true });
  }, [params, setParams]);

  async function connect(connectorKey) {
    setError(null);
    try {
      const { authorizeUrl } = await api.post(`/connections/${connectorKey}/start`, {});
      // A full navigation, not a popup: platforms block their consent screens
      // inside frames, and popups get swallowed by blockers.
      window.location.href = authorizeUrl;
    } catch (err) {
      setError(err.message);
    }
  }

  async function startDemo(connectorKey) {
    setError(null);
    try {
      await api.post(`/connections/${connectorKey}/demo`, {});
      setNotice('Demo connected. Use “Simulate a message” to see it arrive in the Inbox.');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function simulate(connection) {
    setError(null);
    try {
      const result = await api.post(`/connections/${connection.id}/simulate`, {});
      setNotice(`A message from ${result.contact} just arrived — open the Inbox to see it.`);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function disconnect(connection) {
    setError(null);
    try {
      const result = await api.del(`/connections/${connection.id}`);
      setNotice(result.note);
      if (selected?.id === connection.id) setSelected(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (!data) return error ? <p className="form-error">{error}</p> : <p className="muted">Loading…</p>;

  const connectionsByConnector = data.connections.reduce((groups, connection) => {
    (groups[connection.connector] ??= []).push(connection);
    return groups;
  }, {});

  return (
    <div>
      <p className="muted">
        Connect an account once and CIF works on its behalf. Sign-in based channels never ask you for an access token.
      </p>

      {error && <p className="form-error">{error}</p>}
      {notice && <p className="form-success">{notice}</p>}

      <div className="connector-grid">
        {data.connectors.map((connector) => {
          const existing = connectionsByConnector[connector.key] ?? [];

          return (
            <div key={connector.key} className="connector-card">
              <div className="connector-head">
                <strong>{connector.label}</strong>
                {connector.auth === 'oauth' ? (
                  <span className="pill neutral">sign-in</span>
                ) : (
                  <span className="pill neutral">token</span>
                )}
              </div>

              <p className="muted">{connector.blurb}</p>
              {connector.note && <p className="field-hint">{connector.note}</p>}

              {existing.map((connection) => (
                <div key={connection.id} className="connection-row">
                  <span>
                    <Link to={`/connections/${connection.id}`}>{connection.externalAccountName || connection.externalAccountId}</Link>{' '}
                    {connection.isDemo ? (
                      <span className="pill warning">demo</span>
                    ) : connection.status === 'active' ? (
                      <span className="pill success">connected</span>
                    ) : (
                      <span className="pill critical">{connection.status}</span>
                    )}
                  </span>
                  {isAdmin && (
                    <span>
                      {connection.isDemo ? (
                        <button type="button" className="btn link" onClick={() => simulate(connection)}>
                          Simulate a message
                        </button>
                      ) : (
                        <button type="button" className="btn link" onClick={() => setSelected(connection)}>
                          Choose account
                        </button>
                      )}
                      <button type="button" className="btn link danger" onClick={() => disconnect(connection)}>
                        Disconnect
                      </button>
                    </span>
                  )}
                </div>
              ))}

              {connection_actions({ connector, isAdmin, connect, startDemo })}
            </div>
          );
        })}
      </div>

      {connection_demo_hint()}

      {selected && <AssetPicker connection={selected} onClose={() => setSelected(null)} onDone={load} />}
    </div>
  );
}

// Kept separate because the reason a button is unavailable matters more than
// the button: "not configured" is a deployment task, not a user error.
function connection_actions({ connector, isAdmin, connect, startDemo }) {
  if (!isAdmin) return null;

  const demoButton = connector.demoAvailable ? (
    <button type="button" className="btn" onClick={() => startDemo(connector.key)}>
      Try a demo
    </button>
  ) : null;

  if (connector.auth === 'token') {
    return (
      <>
        <p className="field-hint">
          Set this up on the Credentials screen — {connector.label} uses a secret you already hold.
        </p>
        {demoButton}
      </>
    );
  }

  // No real integration exists at all — offering a sign-in button would be a lie.
  if (!connector.real) {
    return (
      <>
        <p className="field-hint">
          Not connectable yet. {connector.note} You can still demonstrate it end to end.
        </p>
        {demoButton}
      </>
    );
  }

  if (!connector.configured) {
    return (
      <>
        <p className="field-hint">
          Sign-in isn&apos;t configured on this deployment yet. It needs a Meta app with <code className="mono">META_APP_ID</code> and{' '}
          <code className="mono">META_APP_SECRET</code> set, and the callback URL registered in that app.
          {connector.tokenFallback && ' Until then, you can still add it by token on the Credentials screen.'}
        </p>
        {demoButton}
      </>
    );
  }

  return (
    <>
      <button type="button" className="btn primary" onClick={() => connect(connector.key)}>
        Connect {connector.label}
      </button>
      {connector.requiresReview && (
        <p className="field-hint">
          Connecting accounts you don&apos;t own requires the platform to approve this app first.
        </p>
      )}
      {!connector.canSend && (
        <p className="field-hint">Connecting works today; sending through {connector.label} is still being built.</p>
      )}
      {demoButton}
    </>
  );
}

function connection_demo_hint() {
  return (
    <p className="field-hint">
      A demo connection behaves like a real one everywhere in CIF — it opens conversations, runs flows and fires webhooks. The only
      difference is that nothing is sent to the real platform.
    </p>
  );
}

function AssetPicker({ connection, onClose, onDone }) {
  const [assets, setAssets] = useState(null);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);

  useEffect(() => {
    api
      .get(`/connections/${connection.id}/assets`)
      .then((data) => setAssets(data.assets))
      .catch((err) => {
        setError(err.message);
        setAssets([]);
      });
  }, [connection.id]);

  async function choose(asset) {
    setError(null);
    try {
      await api.post(`/connections/${connection.id}/assets`, { assetId: asset.id });
      setSaved(asset.name);
      onDone();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="detail-panel asset-picker">
      <div className="action-head">
        <strong>Which account should CIF use?</strong>
        <button type="button" className="btn link" onClick={onClose}>
          Close
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}
      {saved && <p className="form-success">Using “{saved}”. It&apos;s on the Credentials screen now.</p>}

      {assets === null && <p className="muted">Asking the platform…</p>}
      {assets?.length === 0 && !error && <p className="muted">Nothing available on this account.</p>}

      {assets?.map((asset) => (
        <div key={asset.id} className="connection-row">
          <span>
            {asset.name} <span className="muted">{asset.detail}</span>
          </span>
          <button type="button" className="btn" onClick={() => choose(asset)}>
            Use this
          </button>
        </div>
      ))}
    </div>
  );
}
