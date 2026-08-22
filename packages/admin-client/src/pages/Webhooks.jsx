import { Fragment, useEffect, useState } from 'react';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const TABS = ['Replies coming in', 'Events going out'];

// Mirrors OUTBOUND_EVENT_TYPES / OUTBOUND_STATUSES on the server. Described in
// the partner's terms rather than ours — "a customer replied" is what they're
// subscribing to; message.inbound is just what it's called on the wire.
const EVENT_TYPES = [
  { value: 'message.inbound', label: 'Inbound message', hint: 'Someone replied to you' },
  { value: 'message.status', label: 'Delivery status', hint: 'A message you sent changed state' },
  { value: 'message.failed', label: 'Send failure', hint: 'A send was rejected by the provider' }
];

const STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed'];

const EMPTY_FORM = {
  label: '',
  url: '',
  eventTypes: ['message.inbound', 'message.status', 'message.failed'],
  statuses: ['delivered', 'failed']
};

export function Webhooks() {
  const [activeTab, setActiveTab] = useState(TABS[0]);

  return (
    <div>
      <div className="tab-bar">
        {TABS.map((tab) => (
          <button key={tab} type="button" className={tab === activeTab ? 'active' : ''} onClick={() => setActiveTab(tab)}>
            {tab}
          </button>
        ))}
      </div>

      {activeTab === 'Replies coming in' ? <Incoming /> : <Outgoing />}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Incoming — the URLs providers call, and what they've sent us.
 * ------------------------------------------------------------------ */

function Incoming() {
  const [config, setConfig] = useState([]);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [copied, setCopied] = useState(null);

  useEffect(() => {
    api.get('/webhooks/config').then(setConfig).catch((err) => setError(err.message));
    api
      .get('/webhooks/events')
      .then((data) => setEvents(data.events))
      .catch((err) => setError(err.message));
  }, []);

  async function copy(url) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setError('Could not copy — select the URL and copy it manually.');
    }
  }

  return (
    <div>
      <p className="muted">
        Paste the URL below into the platform&apos;s own dashboard, so it can tell CIF when a message is delivered or someone
        replies.
      </p>

      {error && <p className="form-error">{error}</p>}

      <h3>Where each platform should call us</h3>
      <table className="data">
        <thead>
          <tr>
            <th>Account</th>
            <th>Provider</th>
            <th>Callback URL</th>
            <th>Verify token</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {config.map((entry) => (
            <tr key={entry.credentialId}>
              <td>{entry.label}</td>
              <td>{MESSAGE_CAPABILITIES[entry.providerType]?.label ?? entry.providerType}</td>
              <td className="mono truncate">{entry.callbackUrl}</td>
              <td>
                {entry.hasVerifyToken ? <span className="pill success">Set</span> : <span className="pill warning">Not set</span>}
              </td>
              <td>
                <button type="button" className="btn link" onClick={() => copy(entry.callbackUrl)}>
                  {copied === entry.callbackUrl ? 'Copied' : 'Copy'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {config.length === 0 && <p className="muted">No accounts yet — connect one under Channels to get a callback URL.</p>}

      {config.some((entry) => !entry.hasVerifyToken) && (
        <p className="muted">
          An account without a verify token can&apos;t complete the provider&apos;s subscription handshake — add one by editing that
          account.
        </p>
      )}

      <h3>What has arrived</h3>
      <p className="muted">Exactly what each platform sent, newest first — useful when a status isn&apos;t showing up where you expect.</p>

      <table className="data">
        <thead>
          <tr>
            <th>Type</th>
            <th>Provider</th>
            <th>Matched</th>
            <th>Received</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <Fragment key={event._id}>
              <tr
                className={event._id === expandedId ? 'row-selected' : ''}
                onClick={() => setExpandedId(expandedId === event._id ? null : event._id)}
              >
                <td className="mono">{event.eventType}</td>
                <td>{MESSAGE_CAPABILITIES[event.providerType]?.label ?? event.providerType}</td>
                <td>
                  {event.matched ? <span className="pill success">Linked</span> : <span className="pill neutral">Unmatched</span>}
                </td>
                <td className="mono">{new Date(event.receivedAt).toLocaleString()}</td>
              </tr>
              {expandedId === event._id && (
                <tr>
                  <td colSpan={4}>
                    <div className="detail-panel">
                      {event.processingError && (
                        <div className="field">
                          <label>Processing error</label>
                          <p className="form-error">{event.processingError}</p>
                        </div>
                      )}
                      <div className="field">
                        <label>Exactly what arrived</label>
                        <div className="box mono">{JSON.stringify(event.rawPayload, null, 2)}</div>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>

      {events.length === 0 && (
        <p className="muted">Nothing has arrived yet. Events appear here once the platform starts calling the URL above.</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Outgoing — where CIF pushes events, for a CRM or any other system.
 * ------------------------------------------------------------------ */

function Outgoing() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [endpoints, setEndpoints] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [newSecret, setNewSecret] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  function load() {
    api
      .get('/webhook-endpoints')
      .then(setEndpoints)
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  function toggle(list, value) {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  // A name and a URL are the minimum; subscribing to nothing would register an
  // endpoint that never fires, so the button stays grey until it would work.
  const canCreate =
    form.label.trim().length > 0 &&
    form.url.trim().length > 0 &&
    form.eventTypes.length > 0 &&
    (!form.eventTypes.includes('message.status') || form.statuses.length > 0);

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setCreating(true);
    try {
      const created = await api.post('/webhook-endpoints', {
        label: form.label.trim(),
        url: form.url.trim(),
        eventTypes: form.eventTypes,
        statuses: form.statuses
      });
      setNewSecret({ label: created.label, secret: created.secret });
      setForm(EMPTY_FORM);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function setEnabled(endpoint, enabled) {
    setError(null);
    try {
      await api.patch(`/webhook-endpoints/${endpoint.id}`, { enabled });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(endpoint) {
    setError(null);
    try {
      await api.del(`/webhook-endpoints/${endpoint.id}`);
      if (selectedId === endpoint.id) setSelectedId(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function sendTest(endpoint) {
    setError(null);
    setNotice(null);
    try {
      const result = await api.post(`/webhook-endpoints/${endpoint.id}/test`, {});
      setNotice(
        result.status === 'delivered'
          ? `${endpoint.label} answered ${result.responseStatus}. Test event delivered.`
          : `${endpoint.label} did not accept the test: ${result.error}`
      );
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <p className="muted">
        Register a URL and CIF will POST events to it as they happen — a customer replying, a message reaching its recipient, a send
        failing. Every request is signed, and one that fails is retried for about an hour.
      </p>

      {error && <p className="form-error">{error}</p>}
      {notice && <p className="form-success">{notice}</p>}

      {newSecret && (
        <div className="secret-callout">
          <div>
            <strong>Signing secret for {newSecret.label}</strong>
            <div className="muted">Verify every request against this. You can look it up again from the endpoint&apos;s row.</div>
          </div>
          <code className="mono">{newSecret.secret}</code>
          <button type="button" className="btn link" onClick={() => setNewSecret(null)}>
            Dismiss
          </button>
        </div>
      )}

      <table className="data">
        <thead>
          <tr>
            <th>Endpoint</th>
            <th>Events</th>
            <th>Health</th>
            <th>Last delivery</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {endpoints.map((endpoint) => (
            <Fragment key={endpoint.id}>
              <tr
                className={endpoint.id === selectedId ? 'row-selected' : ''}
                onClick={() => setSelectedId(selectedId === endpoint.id ? null : endpoint.id)}
              >
                <td>
                  <div>{endpoint.label}</div>
                  <div className="muted mono truncate">{endpoint.url}</div>
                </td>
                <td className="mono">{endpoint.eventTypes.length} subscribed</td>
                <td>
                  {!endpoint.enabled ? (
                    <span className="pill critical">Disabled</span>
                  ) : endpoint.lastStatus === 'failed' ? (
                    <span className="pill warning">Failing ({endpoint.consecutiveFailures})</span>
                  ) : endpoint.lastStatus === 'delivered' ? (
                    <span className="pill success">Healthy</span>
                  ) : (
                    <span className="pill neutral">Untested</span>
                  )}
                </td>
                <td className="mono">{endpoint.lastDeliveryAt ? new Date(endpoint.lastDeliveryAt).toLocaleString() : '—'}</td>
                <td>
                  {isAdmin && (
                    <button
                      type="button"
                      className="btn link"
                      onClick={(event) => {
                        event.stopPropagation();
                        sendTest(endpoint);
                      }}
                    >
                      Send test
                    </button>
                  )}
                </td>
              </tr>

              {endpoint.autoDisabledAt && (
                <tr>
                  <td colSpan={5}>
                    <p className="form-error">
                      CIF stopped sending to {endpoint.label} after {endpoint.consecutiveFailures} failed deliveries
                      {endpoint.lastError ? ` (${endpoint.lastError})` : ''}. Fix the receiver, then re-enable it below — events raised
                      while it was off are not resent.
                    </p>
                  </td>
                </tr>
              )}

              {selectedId === endpoint.id && (
                <tr>
                  <td colSpan={5}>
                    <EndpointDetail endpoint={endpoint} isAdmin={isAdmin} onChange={load} onEnabled={setEnabled} onRemove={remove} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>

      {endpoints.length === 0 && <p className="muted">No outgoing endpoints yet. Add one below to start receiving events.</p>}

      {isAdmin && (
        <>
          <h3>Add an endpoint</h3>
          <form className="stacked-form" onSubmit={handleCreate}>
            <label className="field">
              <span>Name</span>
              <input
                type="text"
                value={form.label}
                placeholder="e.g. Acme CRM"
                onChange={(event) => setForm({ ...form, label: event.target.value })}
              />
            </label>

            <label className="field">
              <span>URL</span>
              <input
                type="text"
                value={form.url}
                placeholder="https://crm.example.com/hooks/cif"
                onChange={(event) => setForm({ ...form, url: event.target.value })}
              />
              <span className="field-hint">Must be https, unless you&apos;re developing against localhost.</span>
            </label>

            <fieldset className="check-group">
              <legend>Events</legend>
              {EVENT_TYPES.map((eventType) => (
                <Fragment key={eventType.value}>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={form.eventTypes.includes(eventType.value)}
                      onChange={() => setForm({ ...form, eventTypes: toggle(form.eventTypes, eventType.value) })}
                    />
                    <span>
                      {eventType.label} <span className="muted">— {eventType.hint}</span>
                    </span>
                  </label>

                  {/* Directly under its own checkbox — placed after the whole
                      list it would read as belonging to the last event. */}
                  {eventType.value === 'message.status' && form.eventTypes.includes('message.status') && (
                    <div className="check-nested">
                      <span className="muted">
                        Which status changes? Each one you add is another request per message — most integrations only need the outcome.
                      </span>
                      {STATUSES.map((status) => (
                        <label key={status} className="check-row">
                          <input
                            type="checkbox"
                            checked={form.statuses.includes(status)}
                            onChange={() => setForm({ ...form, statuses: toggle(form.statuses, status) })}
                          />
                          <span>{status}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </Fragment>
              ))}
            </fieldset>

            <button type="submit" className="btn primary" disabled={!canCreate || creating}>
              {creating ? 'Adding…' : 'Add endpoint'}
            </button>
          </form>
        </>
      )}
    </div>
  );
}

function EndpointDetail({ endpoint, isAdmin, onChange, onEnabled, onRemove }) {
  const [deliveries, setDeliveries] = useState([]);
  const [secret, setSecret] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [error, setError] = useState(null);

  function loadDeliveries() {
    api
      .get(`/webhook-endpoints/${endpoint.id}/deliveries?limit=15`)
      .then((data) => setDeliveries(data.deliveries))
      .catch((err) => setError(err.message));
  }

  useEffect(loadDeliveries, [endpoint.id]);

  async function reveal() {
    setError(null);
    try {
      const data = await api.get(`/webhook-endpoints/${endpoint.id}/secret`);
      setSecret(data.secret);
    } catch (err) {
      setError(err.message);
    }
  }

  async function rotate() {
    setError(null);
    try {
      const data = await api.post(`/webhook-endpoints/${endpoint.id}/rotate-secret`, {});
      setSecret(data.secret);
    } catch (err) {
      setError(err.message);
    }
  }

  async function replay(delivery) {
    setError(null);
    try {
      await api.post(`/webhook-endpoints/deliveries/${delivery._id}/replay`, {});
      setTimeout(() => {
        loadDeliveries();
        onChange();
      }, 600);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="detail-panel">
      {error && <p className="form-error">{error}</p>}

      <div className="kv-list">
        <div className="kv-row">
          <span className="k">URL</span>
          <span className="v mono">{endpoint.url}</span>
        </div>
        <div className="kv-row">
          <span className="k">Events</span>
          <span className="v mono">{endpoint.eventTypes.join(', ')}</span>
        </div>
        {endpoint.eventTypes.includes('message.status') && (
          <div className="kv-row">
            <span className="k">Statuses</span>
            <span className="v mono">{endpoint.statuses.join(', ')}</span>
          </div>
        )}
        {isAdmin && (
          <div className="kv-row">
            <span className="k">Signing secret</span>
            <span className="v mono">
              {secret ?? '••••••••••••••••'}{' '}
              <button type="button" className="btn link" onClick={reveal}>
                Reveal
              </button>
              <button type="button" className="btn link" onClick={rotate}>
                Rotate
              </button>
            </span>
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="inline-form">
          <button type="button" className="btn" onClick={() => onEnabled(endpoint, !endpoint.enabled)}>
            {endpoint.enabled ? 'Disable' : 'Enable'}
          </button>
          <button type="button" className="btn link danger" onClick={() => onRemove(endpoint)}>
            Delete
          </button>
        </div>
      )}

      <h4>Recent deliveries</h4>
      {deliveries.length === 0 && <p className="muted">Nothing delivered yet. Use Send test to check the endpoint responds.</p>}

      {deliveries.length > 0 && (
        <table className="data">
          <thead>
            <tr>
              <th>Event</th>
              <th>Status</th>
              <th>Attempts</th>
              <th>When</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {deliveries.map((delivery) => (
              <Fragment key={delivery._id}>
                <tr onClick={() => setExpandedId(expandedId === delivery._id ? null : delivery._id)}>
                  <td className="mono">{delivery.eventType}</td>
                  <td>
                    {delivery.status === 'delivered' ? (
                      <span className="pill success">Delivered {delivery.responseStatus}</span>
                    ) : delivery.status === 'failed' ? (
                      <span className="pill critical">Failed</span>
                    ) : (
                      <span className="pill warning">Retrying</span>
                    )}
                  </td>
                  <td className="mono">
                    {delivery.attempt} of {delivery.maxAttempts}
                  </td>
                  <td className="mono">{new Date(delivery.createdAt).toLocaleString()}</td>
                  <td>
                    {isAdmin && delivery.status !== 'pending' && (
                      <button
                        type="button"
                        className="btn link"
                        onClick={(event) => {
                          event.stopPropagation();
                          replay(delivery);
                        }}
                      >
                        Replay
                      </button>
                    )}
                  </td>
                </tr>
                {expandedId === delivery._id && (
                  <tr>
                    <td colSpan={5}>
                      <div className="field">
                        <label>What we sent</label>
                        <div className="box mono">{JSON.stringify(delivery.payload, null, 2)}</div>
                      </div>
                      {delivery.error && (
                        <div className="field">
                          <label>Last error</label>
                          <div className="box mono">{delivery.error}</div>
                        </div>
                      )}
                      {delivery.status === 'pending' && delivery.nextAttemptAt && (
                        <p className="muted">Next attempt at {new Date(delivery.nextAttemptAt).toLocaleString()}.</p>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
