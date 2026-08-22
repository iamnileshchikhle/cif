import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { summarizeMessage } from 'cif/message-preview';
import { api } from '../api/client.js';
import { ChannelTile, brandOf } from '../components/ChannelTile.jsx';
import { useAuth } from '../context/AuthContext.jsx';

// New messages arrive by webhook, not by anything this tab did, so the only way
// to see them is to ask. Ten seconds is frequent enough to feel live without
// making the list query a background job.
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

  // A person gets the initials of their name; an address gets its first two
  // characters; a phone number gets its last two, which is how support tools
  // tell otherwise-identical numbers apart.
  if (name) {
    const words = name.split(/\s+/).filter(Boolean);
    return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
  }

  const contact = String(conversation.contact ?? '');
  const letters = contact.replace(/[^a-zA-Z0-9]/g, '');
  if (!letters) return '?';

  return (/^\d+$/.test(letters) ? letters.slice(-2) : letters.slice(0, 2)).toUpperCase();
}

export function Inbox() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [conversations, setConversations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  // Tapping a channel on Home lands here already filtered to it.
  const [params] = useSearchParams();
  const [channel, setChannel] = useState(params.get('channel') ?? 'All');
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [error, setError] = useState(null);

  // The channel list is derived from an unfiltered fetch, so switching to a
  // channel never removes the tile you'd switch back with.
  const [allConversations, setAllConversations] = useState([]);

  const loadList = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());

    try {
      const data = await api.get(`/conversations?${params.toString()}`);
      setAllConversations(data.conversations);
      setConversations(
        channel === 'All' ? data.conversations : data.conversations.filter((c) => c.providerType === channel)
      );
      return data.conversations;
    } catch (err) {
      setError(err.message);
      return [];
    }
  }, [channel, search]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    const timer = setInterval(loadList, POLL_MS);
    return () => clearInterval(timer);
  }, [loadList]);

  const selected = conversations.find((conversation) => conversation.id === selectedId) ?? null;

  // One tile per channel that actually has a conversation, ordered by how
  // recently it was used — a strip of ten mostly-empty channels is noise.
  const channelsPresent = [];
  for (const conversation of allConversations) {
    let entry = channelsPresent.find((item) => item.key === conversation.providerType);
    if (!entry) {
      entry = { key: conversation.providerType, unread: 0 };
      channelsPresent.push(entry);
    }
    entry.unread += conversation.unreadCount;
  }
  const totalUnread = allConversations.reduce((sum, conversation) => sum + conversation.unreadCount, 0);

  return (
    <div className="inbox" data-view={selectedId ? 'thread' : 'list'}>
      <aside className="inbox-list">
        <div className="inbox-filters">
          <input
            type="search"
            className="search-box"
            placeholder="Search conversations…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />

          <div className="channel-strip">
            <button
              type="button"
              className={`channel-pick${channel === 'All' ? ' on' : ''}`}
              onClick={() => setChannel('All')}
              title="Every channel"
            >
              <span className="tile all-tile">All</span>
              {totalUnread > 0 && <span className="pick-badge">{totalUnread}</span>}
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
                <ChannelTile channel={key} />
                {unread > 0 && <span className="pick-badge">{unread}</span>}
              </button>
            ))}
          </div>
        </div>

        {error && <p className="form-error">{error}</p>}

        {conversations.length === 0 && (
          <p className="muted inbox-empty">
            No conversations yet. They appear as soon as someone writes to you — or as soon as you message someone.
          </p>
        )}

        <ul className="conversation-list">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                className={`conversation-row${conversation.id === selectedId ? ' active' : ''}`}
                onClick={() => setSelectedId(conversation.id)}
              >
                <span className="avatar">{initials(conversation)}</span>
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
                    {conversation.unreadCount > 0 && <span className="unread-badge">{conversation.unreadCount}</span>}
                  </span>
                  <span className="conversation-channel muted">
                    {MESSAGE_CAPABILITIES[conversation.providerType]?.label ?? conversation.providerType}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="inbox-thread">
        {selected ? (
          <Thread
            conversation={selected}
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

function Thread({ conversation, isAdmin, onChanged, onBack }) {
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState(null);
  const bottomRef = useRef(null);
  const lastCountRef = useRef(0);

  const load = useCallback(async () => {
    try {
      const data = await api.get(`/conversations/${conversation.id}/messages`);
      setMessages(data.messages);
    } catch (err) {
      setError(err.message);
    }
  }, [conversation.id]);

  // Opening a thread is what marks it read — that's what the user just did.
  useEffect(() => {
    lastCountRef.current = 0;
    load();
    api
      .post(`/conversations/${conversation.id}/read`, {})
      .then(onChanged)
      .catch(() => {});
  }, [conversation.id, load, onChanged]);

  useEffect(() => {
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Only scroll when something new arrived, so reading back through history
  // isn't yanked to the bottom every time the poll fires.
  useEffect(() => {
    if (messages.length > lastCountRef.current) {
      bottomRef.current?.scrollIntoView({ block: 'end' });
    }
    lastCountRef.current = messages.length;
  }, [messages]);

  return (
    <>
      <header className="thread-header">
        <button type="button" className="btn link thread-back" onClick={onBack} aria-label="Back to conversations">
          ←
        </button>
        <span className="avatar">{initials(conversation)}</span>
        <div>
          <div className="thread-name">{conversation.contactName?.trim() || conversation.contact}</div>
          <div className="muted thread-meta">
            {MESSAGE_CAPABILITIES[conversation.providerType]?.label ?? conversation.providerType}
            {conversation.windowOpen && conversation.windowExpiresAt && (
              <> · replies open until {new Date(conversation.windowExpiresAt).toLocaleString()}</>
            )}
          </div>
        </div>
      </header>

      <div className="thread-scroll" data-channel={conversation.providerType}>
        {error && <p className="form-error">{error}</p>}

        {messages.map((message) => (
          <Bubble key={message._id} message={message} />
        ))}

        <div ref={bottomRef} />
      </div>

      <Composer conversation={conversation} isAdmin={isAdmin} onSent={() => { load(); onChanged(); }} />
    </>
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
  if (status === 'read') return '✓✓';
  if (status === 'delivered') return '✓✓';
  if (status === 'sent') return '✓';
  if (status === 'failed') return '!';
  return '·';
}

function Composer({ conversation, isAdmin, onSent }) {
  const [text, setText] = useState('');
  const [templates, setTemplates] = useState([]);
  const [templateName, setTemplateName] = useState('');
  const [variables, setVariables] = useState([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const windowClosed = !conversation.windowOpen;

  // Only fetched when it's the only way to reply — no point loading templates
  // for a conversation that accepts plain text.
  useEffect(() => {
    if (!windowClosed || !isAdmin) return;
    api
      .get(`/templates?providerType=${conversation.providerType}`)
      .then((data) => {
        const usable = (data.templates ?? data).filter((template) => template.status === 'approved');
        setTemplates(usable);
      })
      .catch(() => setTemplates([]));
  }, [windowClosed, isAdmin, conversation.providerType, conversation.id]);

  useEffect(() => {
    setText('');
    setTemplateName('');
    setVariables([]);
    setError(null);
  }, [conversation.id]);

  const selectedTemplate = templates.find((template) => template.name === templateName) ?? null;
  const slotCount = selectedTemplate ? (selectedTemplate.body.match(/\{\{(\d+)\}\}/g) ?? []).length : 0;

  if (!isAdmin) {
    return <div className="composer muted">Viewers can read conversations but not reply.</div>;
  }

  async function send(event) {
    event.preventDefault();
    setError(null);
    setSending(true);

    try {
      const body = windowClosed
        ? { type: 'template', templateName, templateVariables: variables }
        : { type: 'text', text: text.trim() };

      await api.post(`/conversations/${conversation.id}/reply`, body);
      setText('');
      setTemplateName('');
      setVariables([]);
      onSent();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  if (windowClosed) {
    return (
      <form className="composer closed" onSubmit={send}>
        <p className="window-closed">
          This conversation has been quiet for more than 24 hours. WhatsApp will only deliver an approved template until they reply
          again.
        </p>

        {error && <p className="form-error">{error}</p>}

        {templates.length === 0 ? (
          <p className="muted">No approved templates yet — create one on the Templates screen and submit it to Meta.</p>
        ) : (
          <>
            <select value={templateName} onChange={(event) => { setTemplateName(event.target.value); setVariables([]); }}>
              <option value="">Choose an approved template…</option>
              {templates.map((template) => (
                <option key={template._id} value={template.name}>
                  {template.name}
                </option>
              ))}
            </select>

            {selectedTemplate && <p className="template-preview mono">{selectedTemplate.body}</p>}

            {Array.from({ length: slotCount }, (_, index) => (
              <input
                key={index}
                type="text"
                placeholder={`Value for {{${index + 1}}}`}
                value={variables[index] ?? ''}
                onChange={(event) => {
                  const next = [...variables];
                  next[index] = event.target.value;
                  setVariables(next);
                }}
              />
            ))}

            <button type="submit" className="btn primary" disabled={!templateName || sending}>
              {sending ? 'Sending…' : 'Send template'}
            </button>
          </>
        )}
      </form>
    );
  }

  return (
    <form className="composer" onSubmit={send}>
      {error && <p className="form-error">{error}</p>}
      <div className="composer-row">
        <textarea
          rows={1}
          value={text}
          placeholder="Type a message…"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends, Shift+Enter is a newline — the convention every
            // chat app has trained people on.
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              if (text.trim() && !sending) send(event);
            }
          }}
        />
        <button type="submit" className="btn primary" disabled={!text.trim() || sending}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </div>
    </form>
  );
}
