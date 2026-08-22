import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CONNECTORS } from 'cif/connector-registry';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

// Connecting an account is the moment someone decides whether to trust this
// product with their business page. So the screen rehearses what the platform
// is about to ask before sending anyone there, names every permission in plain
// words, and never shows a button that cannot work.

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'signin', label: 'Sign-in' },
  { key: 'token', label: 'Token' },
  { key: 'demo', label: 'Demo only' }
];

function brandOf(key) {
  const connector = CONNECTORS[key];
  return { mono: connector?.mono ?? String(key).slice(0, 2).toUpperCase(), tint: connector?.tint ?? '#6b6f7a' };
}

function Tile({ connector, size = '' }) {
  const { mono, tint } = brandOf(connector);
  return (
    <span className={`tile ${size}`.trim()} style={{ background: tint }} aria-hidden="true">
      {mono}
    </span>
  );
}

export function Connections() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [menuFor, setMenuFor] = useState(null);
  const [consentFor, setConsentFor] = useState(null);
  const [pickerFor, setPickerFor] = useState(null);
  const [confirmFor, setConfirmFor] = useState(null);
  const [busy, setBusy] = useState(false);

  // Three screens used to answer "what channels do I have": this one, plus a
  // status table and a credential list. It now asks for all three sources so
  // the question has one place to be answered.
  const load = useCallback(() => {
    Promise.all([
      api.get('/connections'),
      api.get('/credentials').catch(() => []),
      api.get('/billing').then((billing) => billing.plan).catch(() => null)
    ])
      .then(([connections, credentials, plan]) => setData({ ...connections, credentials, plan }))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  // The OAuth callback sends the browser back here with a result to report.
  useEffect(() => {
    const status = params.get('status');
    if (!status) return;
    setNotice(
      status === 'connected'
        ? 'Signed in. Choose which account CIF should act on.'
        : 'That sign-in did not finish. Nothing was connected.'
    );
    params.delete('status');
    setParams(params, { replace: true });
  }, [params, setParams]);

  useEffect(() => {
    if (!menuFor) return undefined;
    const close = () => setMenuFor(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuFor]);

  if (!data) return error ? <p className="form-error">{error}</p> : <p className="muted">Loading…</p>;

  const { connectors, connections, credentials = [], plan } = data;
  const byKey = Object.fromEntries(connectors.map((connector) => [connector.key, connector]));

  async function beginSignIn(key) {
    setBusy(true);
    setError(null);
    try {
      const { authorizeUrl } = await api.post(`/connections/${key}/start`, {});
      // Full navigation, not a popup: platforms refuse to render consent in a
      // frame, and popups get swallowed by blockers.
      window.location.href = authorizeUrl;
    } catch (err) {
      setError(err.message);
      setConsentFor(null);
      setBusy(false);
    }
  }

  async function startDemo(key) {
    setError(null);
    try {
      await api.post(`/connections/${key}/demo`, {});
      setNotice(`${byKey[key].label} demo connected. Use its menu to simulate a message.`);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function simulate(connection) {
    setError(null);
    try {
      const result = await api.post(`/connections/${connection.id}/simulate`, {});
      setNotice(`A message from ${result.contact} just arrived — it's in the Inbox.`);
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
      setConfirmFor(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  const matches = (connector) => {
    if (search && !connector.label.toLowerCase().includes(search.toLowerCase())) return false;
    if (filter === 'signin') return connector.auth === 'oauth' && connector.real;
    if (filter === 'token') return connector.auth === 'token';
    if (filter === 'demo') return !connector.real;
    return true;
  };

  const available = connectors.filter(matches);

  // Credentials that came from a pasted secret rather than a sign-in. They have
  // no Connection row, so they'd otherwise vanish from this screen entirely.
  const fromConnection = new Set(
    credentials.filter((credential) => credential.config?.connectionId).map((credential) => credential.id)
  );
  const tokenAccounts = credentials.filter((credential) => !fromConnection.has(credential.id));

  return (
    <div>
      {error && <p className="form-error">{error}</p>}
      {notice && <p className="form-success">{notice}</p>}

      {connections.length === 0 && tokenAccounts.length === 0 ? (
        <div className="empty">
          <Tile connector="whatsapp" size="lg" />
          <h3>Connect your first channel</h3>
          <p>
            CIF acts on behalf of an account you connect once. Sign in to the platform and pick the Page, number or
            profile it should use — you never have to hunt for an access token.
          </p>
        </div>
      ) : (
        <>
          <div className="section-head">
            <h3>Your accounts</h3>
            <span className="muted">{connections.length + tokenAccounts.length}</span>
          </div>

          <div className="connector-grid">
            {connections.map((connection) => {
              const connector = byKey[connection.connector] ?? {};
              const broken = connection.status !== 'active' && !connection.isDemo;

              return (
                <div
                  key={connection.id}
                  className={`account-card${broken ? ' attention' : connection.isDemo ? ' watch' : ''}`}
                >
                  <div className="acct-id">
                    <Tile connector={connection.connector} />
                    <div style={{ minWidth: 0 }}>
                      <div className="acct-name">
                        <Link to={`/channels/${connection.id}`}>
                          {connection.externalAccountName || connection.externalAccountId}
                        </Link>
                      </div>
                      <div className="acct-handle">{connector.label ?? connection.connector}</div>
                    </div>

                    {isAdmin && (
                      <button
                        type="button"
                        className="kebab"
                        style={{ marginLeft: 'auto' }}
                        aria-label="Account actions"
                        aria-expanded={menuFor === connection.id}
                        onClick={(event) => {
                          event.stopPropagation();
                          setMenuFor(menuFor === connection.id ? null : connection.id);
                        }}
                      >
                        ⋯
                      </button>
                    )}
                  </div>

                  {menuFor === connection.id && (
                    <div className="menu" onClick={(event) => event.stopPropagation()}>
                      <Link className="btn link" to={`/channels/${connection.id}`}>
                        Open profile
                      </Link>
                      {connection.isDemo && (
                        <button type="button" onClick={() => { setMenuFor(null); simulate(connection); }}>
                          Simulate a message
                        </button>
                      )}
                      {!connection.isDemo && connector.sendImplemented && (
                        <button type="button" onClick={() => { setMenuFor(null); setPickerFor(connection); }}>
                          Choose what to use
                        </button>
                      )}
                      <button
                        type="button"
                        className="danger"
                        onClick={() => { setMenuFor(null); setConfirmFor(connection); }}
                      >
                        Disconnect
                      </button>
                    </div>
                  )}

                  <div className="acct-foot">
                    {connection.isDemo ? (
                      <span className="pill warning">demo</span>
                    ) : broken ? (
                      <span className="pill critical">{connection.status}</span>
                    ) : (
                      <span className="pill success">connected</span>
                    )}
                    <span className="muted">
                      {connection.expiresAt
                        ? `access until ${new Date(connection.expiresAt).toLocaleDateString()}`
                        : 'no stated expiry'}
                    </span>
                  </div>

                  {broken && connection.statusDetail && <p className="field-hint">{connection.statusDetail}</p>}
                </div>
              );
            })}

            {tokenAccounts.map((credential) => (
              <div key={credential.id} className="account-card">
                <div className="acct-id">
                  <Tile connector={credential.providerType} />
                  <div style={{ minWidth: 0 }}>
                    <div className="acct-name">{credential.label}</div>
                    <div className="acct-handle">{byKey[credential.providerType]?.label ?? credential.providerType}</div>
                  </div>
                  {isAdmin && (
                    <Link className="btn link" style={{ marginLeft: 'auto' }} to="/credentials">
                      Edit
                    </Link>
                  )}
                </div>

                <div className="acct-foot">
                  {credential.config?.demo ? (
                    <span className="pill warning">demo</span>
                  ) : credential.lastTestStatus === 'verified' ? (
                    <span className="pill success">verified</span>
                  ) : credential.lastTestStatus === 'failed' ? (
                    <span className="pill critical">failed</span>
                  ) : (
                    <span className="pill neutral">untested</span>
                  )}
                  <span className="muted">set up with a token</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-head">
        <h3>Add a channel</h3>
        <span className="muted">{available.length}</span>
      </div>

      <div className="toolbar">
        <input
          type="search"
          className="search-box"
          placeholder="Search channels…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {FILTERS.map((option) => (
          <button
            key={option.key}
            type="button"
            className={`chip${filter === option.key ? ' active' : ''}`}
            onClick={() => setFilter(option.key)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="connector-grid">
        {available.map((connector) => (
          <div key={connector.key} className="connector-card">
            <div className="connector-head">
              <Tile connector={connector.key} />
              <div>
                <div className="acct-name">{connector.label}</div>
                <div className="muted" style={{ fontSize: '0.75rem' }}>
                  {connector.auth === 'oauth' ? 'Connect by signing in' : 'Connect with a token'}
                </div>
              </div>
            </div>

            <p className="muted">{connector.blurb}</p>
            {connector.note && <p className="field-hint">{connector.note}</p>}

            {/* The old status table existed to answer this one question. */}
            {plan && connector.sendImplemented && !plan.allowedProviderTypes.includes(connector.key) && (
              <p className="field-hint">
                Not on your {plan.name} plan. <Link to="/settings">Upgrade</Link> to use it.
              </p>
            )}

            {isAdmin && (
              <div className="toolbar" style={{ marginBottom: 0, flexWrap: 'wrap' }}>
                {connector.auth === 'token' ? (
                  <Link className="btn" to="/credentials">
                    Set up
                  </Link>
                ) : connector.real && connector.configured ? (
                  <button type="button" className="btn primary" onClick={() => setConsentFor(connector)}>
                    Connect
                  </button>
                ) : null}

                {connector.demoAvailable && (
                  <button type="button" className="btn" onClick={() => startDemo(connector.key)}>
                    Try a demo
                  </button>
                )}
              </div>
            )}

            {/* Why a button is missing matters more than the button. */}
            {!connector.real && <p className="field-hint">No live integration yet — the demo runs end to end.</p>}
            {connector.real && connector.auth === 'oauth' && !connector.configured && (
              <p className="field-hint">
                Sign-in needs a Meta app on this deployment — set <code className="mono">META_APP_ID</code> and{' '}
                <code className="mono">META_APP_SECRET</code>.
              </p>
            )}
          </div>
        ))}
      </div>

      {available.length === 0 && <p className="muted">No channels match that.</p>}

      {consentFor && (
        <ConsentDialog
          connector={consentFor}
          busy={busy}
          onCancel={() => setConsentFor(null)}
          onContinue={() => beginSignIn(consentFor.key)}
        />
      )}

      {pickerFor && (
        <AssetDialog
          connection={pickerFor}
          onClose={() => setPickerFor(null)}
          onDone={() => {
            setPickerFor(null);
            setNotice('Saved. It is under Accounts now.');
            load();
          }}
        />
      )}

      {confirmFor && (
        <ConfirmDisconnect
          connection={confirmFor}
          connector={byKey[confirmFor.connector]}
          onCancel={() => setConfirmFor(null)}
          onConfirm={() => disconnect(confirmFor)}
        />
      )}
    </div>
  );
}

/**
 * Rehearses the platform's own consent screen before sending anyone to it.
 * People decline OAuth because the permission list arrives as a surprise; a
 * plain-English preview of that same list is what stops it being one.
 */
function ConsentDialog({ connector, busy, onCancel, onContinue }) {
  const host = ['instagram', 'messenger', 'whatsapp'].includes(connector.key) ? 'facebook.com' : `${connector.key}.com`;

  const permissions = {
    whatsapp: ['See the WhatsApp numbers on your business account', 'Send and receive messages on those numbers'],
    messenger: ['See the Pages you manage', 'Read and reply to messages sent to those Pages'],
    instagram: ['See the Instagram accounts linked to your Pages', 'Read and reply to direct messages and comments']
  }[connector.key] ?? ['See the accounts you manage', 'Act on the account you choose'];

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label={`Connect ${connector.label}`}>
      <div className="modal wide">
        <div className="popup-chrome">
          <span className="popup-url">🔒 {host}</span>
        </div>

        <div className="modal-head">
          <div>
            <h3>Continue to {connector.label}?</h3>
            <p className="muted">CIF is asking to connect your {connector.label} account.</p>
          </div>
          <Tile connector={connector.key} size="lg" />
        </div>

        <div className="modal-body">
          <p className="muted">CIF will be able to:</p>
          <ul className="impact">
            {permissions.map((permission) => (
              <li key={permission}>
                <span aria-hidden="true">✓</span>
                {permission}
              </li>
            ))}
          </ul>
          <p className="field-hint">
            You can remove this at any time — from {connector.label} settings, or by disconnecting here. CIF never sees
            your password.
          </p>
        </div>

        <div className="modal-foot">
          <span className="muted">You&apos;ll finish on {host}</span>
          <span>
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>{' '}
            <button type="button" className="btn primary" onClick={onContinue} disabled={busy}>
              {busy ? 'Opening…' : 'Continue'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}

function AssetDialog({ connection, onClose, onDone }) {
  const [assets, setAssets] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get(`/connections/${connection.id}/assets`)
      .then((data) => setAssets(data.assets))
      .catch((err) => {
        setError(err.message);
        setAssets([]);
      });
  }, [connection.id]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api.post(`/connections/${connection.id}/assets`, { assetId: chosen });
      onDone();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="Choose what to connect">
      <div className="modal">
        <div className="modal-head">
          <div>
            <h3>Choose what to connect</h3>
            <p className="muted">
              Signed in as {connection.externalAccountName}. Pick what CIF should act on — you can change it later.
            </p>
          </div>
        </div>

        <div className="modal-body">
          {error && <p className="form-error">{error}</p>}
          {assets === null && <p className="muted">Asking the platform…</p>}
          {assets?.length === 0 && !error && <p className="muted">Nothing available on this account.</p>}

          {assets?.map((asset) => (
            <button
              key={asset.id}
              type="button"
              className={`asset-row${chosen === asset.id ? ' on' : ''}`}
              onClick={() => setChosen(asset.id)}
            >
              <span className="tickbox">✓</span>
              <Tile connector={connection.connector} size="sm" />
              <span style={{ minWidth: 0 }}>
                <span className="acct-name">{asset.name}</span>
                <span className="muted" style={{ display: 'block', fontSize: '0.75rem' }}>
                  {asset.detail}
                </span>
              </span>
            </button>
          ))}
        </div>

        <div className="modal-foot">
          <span className="muted">{chosen ? '1 selected' : 'Nothing selected'}</span>
          <span>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>{' '}
            <button type="button" className="btn primary" onClick={save} disabled={!chosen || saving}>
              {saving ? 'Connecting…' : 'Use this'}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Disconnecting breaks things that aren't on screen — automations stop firing
 * and replies stop arriving — so the dialog says what breaks instead of
 * asking "are you sure?".
 */
function ConfirmDisconnect({ connection, connector, onCancel, onConfirm }) {
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="Confirm disconnect">
      <div className="modal">
        <div className="modal-head">
          <div>
            <h3>Disconnect {connection.externalAccountName || connection.externalAccountId}?</h3>
            <p className="muted">CIF stops acting on this account immediately.</p>
          </div>
          <Tile connector={connection.connector} size="lg" />
        </div>

        <div className="modal-body">
          <p className="muted">What this affects:</p>
          <ul className="impact">
            <li>
              <span aria-hidden="true">•</span> Replies on {connector?.label ?? 'this channel'} stop arriving in the
              Inbox.
            </li>
            <li>
              <span aria-hidden="true">•</span> Automations watching it stop running.
            </li>
            <li>
              <span aria-hidden="true">•</span> Past conversations and messages are kept.
            </li>
            <li>
              <span aria-hidden="true">•</span> Credentials made from it are kept — remove those separately.
            </li>
          </ul>
        </div>

        <div className="modal-foot">
          <span />
          <span>
            <button type="button" className="btn" onClick={onCancel}>
              Keep connected
            </button>{' '}
            <button type="button" className="btn link danger" onClick={onConfirm}>
              Disconnect
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
