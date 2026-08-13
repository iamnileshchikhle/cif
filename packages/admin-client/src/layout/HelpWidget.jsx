import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import HelpOutlined from '@mui/icons-material/HelpOutlined';
import Close from '@mui/icons-material/Close';
import ArrowBack from '@mui/icons-material/ArrowBack';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import { TOPICS, SUGGESTED_TOPIC_IDS, getTopic } from '../help/knowledgeBase.js';
import { searchTopics } from '../help/search.js';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

const SUGGESTED = SUGGESTED_TOPIC_IDS.map(getTopic).filter(Boolean);

export function HelpWidget() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState(null);
  const [supportEmail, setSupportEmail] = useState('');
  const panelRef = useRef(null);
  const inputRef = useRef(null);

  const results = useMemo(() => searchTopics(query, TOPICS), [query]);

  // Fetched when the panel first opens rather than on every page load — most
  // sessions never open it, and it's only needed for the escalation link.
  // Superadmins have no organization, so there's no setting to read.
  useEffect(() => {
    if (!open || supportEmail || user.isPlatformSuperadmin) return;
    api
      .get('/settings/general')
      .then((settings) => setSupportEmail(settings.supportEmail ?? ''))
      .catch(() => setSupportEmail(''));
  }, [open, supportEmail, user.isPlatformSuperadmin]);

  // Escape closes the panel — but backs out of an answer first, so it undoes
  // one step at a time rather than throwing away the whole session.
  useEffect(() => {
    if (!open) return undefined;

    function onKeyDown(event) {
      if (event.key !== 'Escape') return;
      if (topic) setTopic(null);
      else setOpen(false);
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, topic]);

  useEffect(() => {
    if (open && !topic) inputRef.current?.focus();
  }, [open, topic]);

  function openTopic(next) {
    setTopic(next);
    panelRef.current?.scrollTo({ top: 0 });
  }

  function goTo(path) {
    setOpen(false);
    navigate(path);
  }

  if (!open) {
    return (
      <button type="button" className="help-launcher" onClick={() => setOpen(true)} aria-label="Open help" title="Need a hand?">
        <HelpOutlined />
      </button>
    );
  }

  return (
    <div className="help-panel" role="dialog" aria-label="Help">
      <header className="help-header">
        {topic ? (
          <button type="button" className="help-icon-button" onClick={() => setTopic(null)} aria-label="Back to search">
            <ArrowBack fontSize="small" />
          </button>
        ) : (
          <span className="help-title">Need a hand?</span>
        )}
        <button type="button" className="help-icon-button" onClick={() => setOpen(false)} aria-label="Close help">
          <Close fontSize="small" />
        </button>
      </header>

      <div className="help-body" ref={panelRef}>
        {topic ? (
          <Answer topic={topic} role={user.role} onOpenTopic={openTopic} onNavigate={goTo} />
        ) : (
          <>
            <label className="help-search">
              <SearchOutlined fontSize="small" />
              <input
                ref={inputRef}
                type="search"
                value={query}
                placeholder="Ask a question…"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>

            {query.trim().length === 0 && (
              <>
                <p className="help-hint">Common questions</p>
                <TopicList topics={SUGGESTED} onSelect={openTopic} />
              </>
            )}

            {query.trim().length > 0 && results.length > 0 && <TopicList topics={results} onSelect={openTopic} />}

            {query.trim().length > 0 && results.length === 0 && (
              <div className="help-empty">
                <p>No answer for that one.</p>
                <SupportLink supportEmail={supportEmail} query={query} />
              </div>
            )}
          </>
        )}
      </div>

      {!topic && <footer className="help-footer">Answers cover this console only — nothing you type here is sent anywhere.</footer>}
    </div>
  );
}

function TopicList({ topics, onSelect }) {
  return (
    <ul className="help-topic-list">
      {topics.map((topic) => (
        <li key={topic.id}>
          <button type="button" onClick={() => onSelect(topic)}>
            {topic.title}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Answer({ topic, role, onOpenTopic, onNavigate }) {
  const related = (topic.related ?? []).map(getTopic).filter(Boolean);

  return (
    <article className="help-answer">
      <h3>{topic.title}</h3>

      {/* Told up front rather than after they've followed four steps to a
          disabled button. */}
      {topic.adminOnly && role !== 'admin' && (
        <p className="help-note warning">You&apos;ll need an admin to do this — your account is a viewer.</p>
      )}

      {topic.blocks.map((block, index) => {
        if (block.p) return <p key={index}>{block.p}</p>;
        if (block.note) return <p key={index} className="help-note">{block.note}</p>;
        if (block.code) return <pre key={index} className="help-code">{block.code}</pre>;
        if (block.steps) {
          return (
            <ol key={index}>
              {block.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          );
        }
        return null;
      })}

      {topic.link && (
        <button type="button" className="btn primary help-cta" onClick={() => onNavigate(topic.link.to)}>
          {topic.link.label}
        </button>
      )}

      {related.length > 0 && (
        <>
          <p className="help-hint">Related</p>
          <TopicList topics={related} onSelect={onOpenTopic} />
        </>
      )}
    </article>
  );
}

function SupportLink({ supportEmail, query }) {
  if (!supportEmail) {
    return <p className="muted">Ask an admin in your organization to set a support email under Settings → General.</p>;
  }

  // Pre-filling the subject means support gets the actual question rather than
  // an empty mail the user has to retype.
  const href = `mailto:${supportEmail}?subject=${encodeURIComponent(`CIF question: ${query.slice(0, 80)}`)}`;
  return (
    <a className="btn" href={href}>
      Email support
    </a>
  );
}
