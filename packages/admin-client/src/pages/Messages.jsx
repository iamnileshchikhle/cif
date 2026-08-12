import { Fragment, useCallback, useEffect, useState } from 'react';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { api } from '../api/client.js';

const STATUS_FILTERS = ['All', 'queued', 'sent', 'delivered', 'read', 'failed'];
const PAGE_SIZE = 25;

function StatusPill({ status }) {
  if (status === 'delivered' || status === 'read' || status === 'sent') {
    return <span className="pill success">{status}</span>;
  }
  if (status === 'queued') return <span className="pill warning">queued</span>;
  if (status === 'blocked') return <span className="pill neutral">blocked</span>;
  return <span className="pill critical">{status}</span>;
}

function summarize(message) {
  const payload = message.payload ?? {};
  if (payload.text) return payload.text;
  if (payload.template?.name) return `template: ${payload.template.name}`;
  if (payload.link) return payload.link;
  if (payload.subject) return payload.subject;
  return message.type;
}

export function Messages() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState('All');
  const [direction, setDirection] = useState('All');
  const [search, setSearch] = useState('');
  const [skip, setSkip] = useState(0);
  const [expandedId, setExpandedId] = useState(null);

  const load = useCallback(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), skip: String(skip) });
    if (status !== 'All') params.set('status', status);
    if (direction !== 'All') params.set('direction', direction);
    if (search.trim()) params.set('search', search.trim());

    api
      .get(`/messages?${params.toString()}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [status, direction, search, skip]);

  useEffect(load, [load]);

  // Any filter change should send you back to the first page — otherwise you
  // can land on an empty page of a now-shorter result set.
  useEffect(() => {
    setSkip(0);
  }, [status, direction, search]);

  const messages = data?.messages ?? [];
  const total = data?.total ?? 0;
  const showingFrom = total === 0 ? 0 : skip + 1;
  const showingTo = Math.min(skip + PAGE_SIZE, total);

  return (
    <div>
      <h2>Messages</h2>
      <p className="muted">Every send and inbound message for your organization. Select a row to see its delivery timeline.</p>

      {error && <p className="form-error">{error}</p>}

      <div className="toolbar">
        <input
          className="search-box"
          type="text"
          placeholder="Search number, address, or provider id…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {STATUS_FILTERS.map((option) => (
          <button key={option} type="button" className={`chip${status === option ? ' active' : ''}`} onClick={() => setStatus(option)}>
            {option}
          </button>
        ))}
        <span style={{ width: '1rem' }} />
        {['All', 'outbound', 'inbound'].map((option) => (
          <button
            key={option}
            type="button"
            className={`chip${direction === option ? ' active' : ''}`}
            onClick={() => setDirection(option)}
          >
            {option}
          </button>
        ))}
      </div>

      <table className="data">
        <thead>
          <tr>
            <th></th>
            <th>To / From</th>
            <th>Provider</th>
            <th>Type</th>
            <th>Status</th>
            <th>Summary</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {messages.map((message) => (
            <Fragment key={message._id}>
              <tr
                className={message._id === expandedId ? 'row-selected' : ''}
                onClick={() => setExpandedId(expandedId === message._id ? null : message._id)}
              >
                <td className="mono">{message.direction === 'outbound' ? 'out' : 'in'}</td>
                <td className="mono">{message.toAddress || message.fromAddress || '—'}</td>
                <td>{MESSAGE_CAPABILITIES[message.providerType]?.label ?? message.providerType}</td>
                <td>{message.type}</td>
                <td>
                  <StatusPill status={message.status} />
                </td>
                <td className="truncate">{summarize(message)}</td>
                <td className="mono">{new Date(message.createdAt).toLocaleString()}</td>
              </tr>
              {expandedId === message._id && (
                <tr>
                  <td colSpan={7}>
                    <div className="detail-panel">
                      <div className="field">
                        <label>Delivery timeline</label>
                        <ol className="timeline">
                          {message.events.map((event, index) => (
                            <li key={index}>
                              <StatusPill status={event.status} />
                              <span className="mono">{new Date(event.occurredAt).toLocaleString()}</span>
                              {event.detail?.message && <span className="timeline-detail">{event.detail.message}</span>}
                            </li>
                          ))}
                        </ol>
                      </div>

                      {message.providerMessageId && (
                        <div className="field">
                          <label>Provider message id</label>
                          <div className="box mono">{message.providerMessageId}</div>
                        </div>
                      )}

                      {message.error?.message && (
                        <div className="field">
                          <label>Error</label>
                          <p className="form-error">{message.error.message}</p>
                        </div>
                      )}

                      <div className="field">
                        <label>Payload sent</label>
                        <div className="box mono">{JSON.stringify(message.payload, null, 2)}</div>
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>

      {messages.length === 0 && <p className="muted">No messages yet — send one from the Compose screen.</p>}

      {total > 0 && (
        <div className="pager">
          <span>
            Showing {showingFrom}–{showingTo} of {total}
          </span>
          <span>
            <button type="button" className="btn link" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE_SIZE))}>
              ← Previous
            </button>
            <button type="button" className="btn link" disabled={showingTo >= total} onClick={() => setSkip(skip + PAGE_SIZE)}>
              Next →
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
