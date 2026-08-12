import { Fragment, useEffect, useState } from 'react';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { api } from '../api/client.js';

export function Webhooks() {
  const [config, setConfig] = useState([]);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [copied, setCopied] = useState(null);

  function load() {
    api.get('/webhooks/config').then(setConfig).catch((err) => setError(err.message));
    api
      .get('/webhooks/events')
      .then((data) => setEvents(data.events))
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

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
      <h2>Webhooks</h2>
      <p className="muted">
        Paste a callback URL into your provider&apos;s dashboard so it can report delivery status and inbound messages back to CIF.
      </p>

      {error && <p className="form-error">{error}</p>}

      <h3>Callback URLs</h3>
      <table className="data">
        <thead>
          <tr>
            <th>Credential</th>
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

      {config.length === 0 && <p className="muted">No credentials yet — add one on the Credentials screen to get a callback URL.</p>}

      {config.some((entry) => !entry.hasVerifyToken) && (
        <p className="muted">
          A credential without a verify token can&apos;t complete the provider&apos;s subscription handshake — add one by editing that
          credential.
        </p>
      )}

      <h3>Recent events</h3>
      <p className="muted">Raw payloads exactly as received, newest first. Useful when a delivery status isn&apos;t showing up on Messages.</p>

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
                      <div className="field">
                        <label>Raw payload</label>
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
        <p className="muted">No webhook events received yet. They&apos;ll appear here once your provider starts calling the URL above.</p>
      )}
    </div>
  );
}
