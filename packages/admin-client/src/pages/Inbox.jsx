import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { summarizeMessage } from 'cif/message-preview';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import DoneAll from '@mui/icons-material/DoneAll';
import PersonOutlined from '@mui/icons-material/PersonOutlined';
import { api } from '../api/client.js';
import { ChannelTile, brandOf } from '../components/ChannelTile.jsx';
import { useAuth } from '../context/AuthContext.jsx';

// Messages arrive by webhook, not by anything this tab did, so the only way to
// see them is to ask. Ten seconds feels live without making the list a job.
const POLL_MS = 10_000;

function relativeTime(value) {
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 604_800) return `${Math.floor(seconds / 86_400)}d`;
  return new Date(value).toLocaleDateString();
}

function initials(conversation) {
  const name = conversation.contactName?.trim();
  if (name) {
    const words = name.split(/\s+/).filter(Boolean);
    return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
  }
  const letters = String(conversation.contact ?? '').replace(/[^a-zA-Z0-9]/g, '');
  if (!letters) return '?';
  return (/^\d+$/.test(letters) ? letters.slice(-2) : letters.slice(0, 2)).toUpperCase();
}

function dayLabel(value) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function Inbox() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [params] = useSearchParams();
  const [all, setAll] = useState([]);
  const [teammates, setTeammates] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [channel, setChannel] = useState(params.get('channel') ?? 'All');
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [error, setError] = useState(null);
  const [closedOpen, setClosedOpen] = useState(false);

  const loadList = useCallback(async () => {
    const query = new URLSearchParams();
    if (search.trim()) query.set('search', search.trim());
    try {
      const data = await api.get(`/conversations?${query.toString()}`);
      setAll(data.conversations);
      setTeammates(data.teammates ?? []);
      return data.conversations;
    } catch (err) {
      setError(err.message);
      return [];
    }
  }, [search]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    const timer = setInterval(loadList, POLL_MS);
    return () => clearInterval(timer);
  }, [loadList]);

  // The channel strip is built from the unfiltered list, so choosing a channel
  // never removes the tile you would switch back with.
  const channelsPresent = useMemo(() => {
    const seen = [];
    for (const conversation of all) {
      let entry = seen.find((item) => item.key === conversation.providerType);
      if (!entry) {
        entry = { key: conversation.providerType, unread: 0 };
        seen.push(entry);
      }
      entry.unread += conversation.unreadCount;
    }
    return seen;
  }, [all]);

  const visible = channel === 'All' ? all : all.filter((c) => c.providerType === channel);
  const open = visible.filter((c) => c.status !== 'closed');
  const closed = visible.filter((c) => c.status === 'closed');
  const selected = all.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="inbox" data-view={selectedId ? 'thread' : 'list'}>
      <aside className="inbox-list">
        <div className="inbox-filters">
          <label className="search-box">
            <SearchOutlined fontSize="small" />
            <input
              type="search"
              placeholder="Search conversations…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>

          <div className="channel-strip">
            <button
              type="button"
              className={`channel-pick${channel === 'All' ? ' on' : ''}`}
              onClick={() => setChannel('All')}
              title="Every channel"
            >
              <span className="tile round all-tile">All</span>
            </button>
            {channelsPresent.map(({ key, unread }) => (
              <button
                key={key}
                type="button"
                className={`channel-pick${channel === key ? ' on' : ''}`}
                onClick={() => setChannel(key)}
                title={brandOf(key).label}
                aria-pressed={channel === key}
              >
                <ChannelTile channel={key} size="round" />
                {unread > 0 && <span className="pick-badge">{unread}</span>}
              </button>
            ))}
          </div>
        </div>

        {error && <p className="form-error">{error}</p>}

        <div className="conversation-scroll">
          <Group
            label="Open"
            count={open.length}
            conversations={open}
            selectedId={selectedId}
            onSelect={setSelectedId}
            expanded
          />

          {closed.length > 0 && (
            <Group
              label="Closed"
              count={closed.length}
              conversations={closed}
              selectedId={selectedId}
              onSelect={setSelectedId}
              expanded={closedOpen}
              onToggle={() => setClosedOpen((value) => !value)}
            />
          )}

          {visible.length === 0 && (
            <p className="muted inbox-empty">Nothing here. Conversations appear as soon as someone writes to you.</p>
          )}
        </div>
      </aside>

      <section className="inbox-thread">
        {selected ? (
          <Thread
            key={selected.id}
            conversation={selected}
            teammates={teammates}
            isAdmin={isAdmin}
            onChanged={loadList}
            onBack={() => setSelectedId(null)}
          />
        ) : (
          <div className="thread-placeholder muted">Pick a conversation to read it.</div>
        )}
      </section>
    </div>
  );
}

function Group({ label, count, conversations, selectedId, onSelect, expanded, onToggle }) {
  return (
    <div className="conv-group">
      <button type="button" className="conv-group-head" onClick={onToggle} disabled={!onToggle}>
        <ExpandMore fontSize="small" className={expanded ? 'chevron open' : 'chevron'} />
        <span>{label}</span>
        <span className="conv-group-count">{count}</span>
      </button>

      {expanded &&
        conversations.map((conversation) => (
          <button
            key={conversation.id}
            type="button"
            className={`conversation-row${conversation.id === selectedId ? ' active' : ''}`}
            onClick={() => onSelect(conversation.id)}
          >
            <span className="conv-avatar">
              <span className="avatar">{initials(conversation)}</span>
              <ChannelTile channel={conversation.providerType} size="pip" />
            </span>

            <span className="conversation-body">
              <span className="conversation-top">
                <span className="conversation-name">{conversation.contactName?.trim() || conversation.contact}</span>
                <span className="conversation-time">{relativeTime(conversation.lastMessageAt)}</span>
              </span>
              <span className="conversation-bottom">
                <span className="conversation-preview">
                  {conversation.lastDirection === 'outbound' && <span className="muted">You: </span>}
                  {conversation.lastMessagePreview}
                </span>
                {conversation.unreadCount > 0 ? (
                  <span className="unread-badge">{conversation.unreadCount}</span>
                ) : conversation.status === 'closed' ? (
                  <DoneAll fontSize="inherit" className="conv-done" />
                ) : null}
              </span>
            </span>
          </button>
        ))}
    </div>
  );
}

function Thread({ conversation, teammates, isAdmin, onChanged, onBack }) {
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('Reply');
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [templates, setTemplates] = useState([]);
  const [templateName, setTemplateName] = useState('');
  const [sending, setSending] = useState(false);
  const [showDetails, setShowDetails] = useState(true);
  const bottomRef = useRef(null);
  const lastCountRef = useRef(0);

  const windowClosed = !conversation.windowOpen;

  const load = useCallback(async () => {
    try {
      const data = await api.get(`/conversations/${conversation.id}/messages`);
      setMessages(data.messages);
    } catch (err) {
      setError(err.message);
    }
  }, [conversation.id]);

  // Opening a thread is what marks it read — that's what the user just did.
  // Keyed on the id alone: onChanged's identity changes whenever the search
  // box does, and depending on it fired a second read mid-flight.
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  useEffect(() => {
    lastCountRef.current = 0;
    load();
    api
      .post(`/conversations/${conversation.id}/read`, {})
      .then(() => changedRef.current())
      .catch(() => {});
  }, [conversation.id, load]);

  useEffect(() => {
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Only scroll when something new arrived, so reading back through history
  // isn't yanked to the bottom every time the poll fires.
  useEffect(() => {
    if (messages.length > lastCountRef.current) bottomRef.current?.scrollIntoView({ block: 'end' });
    lastCountRef.current = messages.length;
  }, [messages]);

  // Templates are only fetched when they're the only way to reply.
  useEffect(() => {
    if (!windowClosed || !isAdmin) return;
    api
      .get(`/templates?providerType=${conversation.providerType}`)
      .then((data) => setTemplates((data.templates ?? data).filter((t) => t.status === 'approved')))
      .catch(() => setTemplates([]));
  }, [windowClosed, isAdmin, conversation.providerType, conversation.id]);

  async function patch(changes) {
    setError(null);
    try {
      await api.patch(`/conversations/${conversation.id}`, changes);
      onChanged();
    } catch (err) {
      setError(err.message);
    }
  }

  async function send(event) {
    event.preventDefault();
    setError(null);
    setSending(true);
    try {
      if (tab === 'Note') {
        await api.post(`/conversations/${conversation.id}/notes`, { body: note.trim() });
        setNote('');
      } else if (windowClosed) {
        await api.post(`/conversations/${conversation.id}/reply`, { type: 'template', templateName });
        setTemplateName('');
      } else {
        await api.post(`/conversations/${conversation.id}/reply`, { type: 'text', text: draft.trim() });
        setDraft('');
      }
      load();
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  let lastDay = null;

  return (
    <>
      <header className="thread-header">
        <button type="button" className="btn link thread-back" onClick={onBack} aria-label="Back to conversations">
          ←
        </button>
        <span className="conv-avatar">
          <span className="avatar">{initials(conversation)}</span>
          <ChannelTile channel={conversation.providerType} size="pip" />
        </span>
        <div className="thread-who">
          <div className="thread-name">{conversation.contactName?.trim() || conversation.contact}</div>
          <div className="muted thread-meta">
            {MESSAGE_CAPABILITIES[conversation.providerType]?.label ?? conversation.providerType} · {conversation.contact}
          </div>
        </div>

        <div className="thread-actions">
          {isAdmin && (
            <select
              className="status-select"
              value={conversation.status}
              onChange={(event) => patch({ status: event.target.value })}
              aria-label="Conversation status"
            >
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>
          )}
          <button type="button" className="btn" onClick={() => setShowDetails((value) => !value)}>
            {showDetails ? 'Hide details' : 'Contact details'}
          </button>
        </div>
      </header>

      <div className="thread-main">
        <div className="thread-column">
          <div className="thread-scroll" data-channel={conversation.providerType}>
            {error && <p className="form-error">{error}</p>}

            {messages.map((message) => {
              const day = dayLabel(message.createdAt);
              const divider = day !== lastDay ? day : null;
              lastDay = day;
              return (
                <div key={message._id}>
                  {divider && (
                    <div className="day-divider">
                      <span>{divider}</span>
                    </div>
                  )}
                  <Bubble message={message} />
                </div>
              );
            })}

            {conversation.notes?.map((entry) => (
              <div key={entry._id} className="thread-note">
                <strong>{entry.authorName || 'Note'}</strong>
                <span>{entry.body}</span>
                <span className="muted">{new Date(entry.createdAt).toLocaleString()}</span>
              </div>
            ))}

            <div ref={bottomRef} />
          </div>

          {windowClosed && (
            <div className="window-note">
              <InfoOutlined fontSize="small" />
              <span>
                <strong>This conversation has been quiet for more than 24 hours.</strong> WhatsApp will only deliver an
                approved template until they reply again.
              </span>
            </div>
          )}

          {isAdmin ? (
            <form className="composer" onSubmit={send}>
              <div className="composer-tabs">
                {['Reply', 'Note'].map((option) => (
                  <button key={option} type="button" className={tab === option ? 'on' : ''} onClick={() => setTab(option)}>
                    {option}
                  </button>
                ))}
              </div>

              {tab === 'Note' ? (
                <>
                  <textarea
                    rows={2}
                    value={note}
                    placeholder="Leave a note for your team — never sent to the contact"
                    onChange={(event) => setNote(event.target.value)}
                  />
                  <div className="composer-row">
                    <span className="muted">Only your team sees this.</span>
                    <button type="submit" className="btn primary" disabled={!note.trim() || sending}>
                      {sending ? 'Saving…' : 'Add note'}
                    </button>
                  </div>
                </>
              ) : windowClosed ? (
                <>
                  {templates.length === 0 ? (
                    <p className="muted">No approved templates yet — create one on the Templates screen.</p>
                  ) : (
                    <select value={templateName} onChange={(event) => setTemplateName(event.target.value)}>
                      <option value="">Choose an approved template…</option>
                      {templates.map((template) => (
                        <option key={template._id} value={template.name}>
                          {template.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="composer-row">
                    <span />
                    <button type="submit" className="btn primary" disabled={!templateName || sending}>
                      {sending ? 'Sending…' : 'Send template'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <textarea
                    rows={2}
                    value={draft}
                    placeholder="Type your message…"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      // Enter sends, Shift+Enter is a newline — the convention
                      // every chat app has trained people on.
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        if (draft.trim() && !sending) send(event);
                      }
                    }}
                  />
                  <div className="composer-row">
                    <span className="muted">Enter to send · Shift+Enter for a new line</span>
                    <button type="submit" className="btn primary" disabled={!draft.trim() || sending}>
                      {sending ? 'Sending…' : 'Send'}
                    </button>
                  </div>
                </>
              )}
            </form>
          ) : (
            <div className="composer muted">Viewers can read conversations but not reply.</div>
          )}
        </div>

        {showDetails && <Details conversation={conversation} teammates={teammates} isAdmin={isAdmin} onPatch={patch} />}
      </div>
    </>
  );
}

function Details({ conversation, teammates, isAdmin, onPatch }) {
  const [tag, setTag] = useState('');

  return (
    <aside className="thread-details">
      <h3>Contact</h3>
      <div className="detail-card">
        <ChannelTile channel={conversation.providerType} />
        <div style={{ minWidth: 0 }}>
          <div className="acct-name">{MESSAGE_CAPABILITIES[conversation.providerType]?.label}</div>
          <div className="acct-handle">{conversation.contact}</div>
        </div>
      </div>

      <div className="kv-list">
        <div className="kv-row">
          <span className="k">Name</span>
          <span className="v">{conversation.contactName?.trim() || '—'}</span>
        </div>
        <div className="kv-row">
          <span className="k">Last message</span>
          <span className="v">{relativeTime(conversation.lastMessageAt)} ago</span>
        </div>
        <div className="kv-row">
          <span className="k">First seen</span>
          <span className="v">{new Date(conversation.firstContactAt).toLocaleDateString()}</span>
        </div>
      </div>

      <h3>Tags</h3>
      <div className="tag-row">
        {conversation.tags.map((entry) => (
          <span key={entry} className="pill neutral">
            {entry}
            {isAdmin && (
              <button
                type="button"
                className="tag-x"
                aria-label={`Remove ${entry}`}
                onClick={() => onPatch({ tags: conversation.tags.filter((t) => t !== entry) })}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {conversation.tags.length === 0 && <span className="muted">None yet.</span>}
      </div>

      {isAdmin && (
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!tag.trim()) return;
            onPatch({ tags: [...conversation.tags, tag.trim()] });
            setTag('');
          }}
        >
          <input type="text" value={tag} placeholder="Add a tag" onChange={(event) => setTag(event.target.value)} />
          <button type="submit" className="btn" disabled={!tag.trim()}>
            Add
          </button>
        </form>
      )}

      <h3>Handling</h3>
      <div className="kv-list">
        <div className="kv-row">
          <span className="k">Assigned to</span>
          <span className="v">
            {isAdmin ? (
              <select
                value={conversation.assignedToUserId ?? ''}
                onChange={(event) => onPatch({ assignedToUserId: event.target.value || null })}
              >
                <option value="">Nobody</option>
                {teammates.map((mate) => (
                  <option key={mate.id} value={mate.id}>
                    {mate.name}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <PersonOutlined fontSize="inherit" />{' '}
                {teammates.find((m) => m.id === conversation.assignedToUserId)?.name ?? 'Nobody'}
              </>
            )}
          </span>
        </div>
        <div className="kv-row">
          <span className="k">Priority</span>
          <span className="v">
            {isAdmin ? (
              <select value={conversation.priority} onChange={(event) => onPatch({ priority: event.target.value })}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            ) : (
              conversation.priority
            )}
          </span>
        </div>
      </div>
    </aside>
  );
}

function Bubble({ message }) {
  const outbound = message.direction === 'outbound';
  const failed = message.status === 'failed';

  return (
    <div className={`bubble-row${outbound ? ' outbound' : ''}`}>
      <div className={`bubble${outbound ? ' outbound' : ''}${failed ? ' failed' : ''}`}>
        <div className="bubble-text">{summarizeMessage(message)}</div>
        <div className="bubble-meta">
          <span>{new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          {outbound && <span className={`ticks${failed ? ' failed' : ''}`}>{statusMark(message.status)}</span>}
        </div>
        {failed && message.error?.message && <div className="bubble-error">{message.error.message}</div>}
      </div>
    </div>
  );
}

// WhatsApp's tick vocabulary, because it's the one people already read fluently.
function statusMark(status) {
  if (status === 'read' || status === 'delivered') return '✓✓';
  if (status === 'sent') return '✓';
  if (status === 'failed') return '!';
  return '·';
}
