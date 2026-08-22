import { useEffect, useMemo, useState } from 'react';
import { TEMPLATE_CAPABILITIES, TEMPLATE_PROVIDER_TYPES } from 'cif/template-capabilities';
import { MESSAGE_CAPABILITIES } from 'cif/message-capabilities';
import { PROVIDER_CREDENTIAL_FIELDS } from 'cif/provider-credential-fields';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

// Per-provider setup guidance. Configuring WhatsApp or Twilio means hunting
// through a dashboard for values whose names don't match ours, so each tab
// says where they come from rather than leaving it to guesswork.
const PROVIDER_HELP = {
  whatsapp: {
    intro: 'From developers.facebook.com → your app → WhatsApp → API Setup.',
    notes: [
      'The temporary token on that page expires after 24 hours — use a System User token for anything lasting.',
      'Phone number ID is the numeric ID beneath "From", not the phone number itself.',
      'A test number can only message recipients you have added and verified in the dashboard.'
    ]
  },
  email: {
    intro: 'Any SMTP service — Gmail, SendGrid, SES, Mailgun, Postmark.',
    notes: [
      'Gmail needs an app password, which requires 2-Step Verification to be enabled first.',
      'The from address must match the authenticated account, or the provider will reject the send.'
    ]
  },
  sms: {
    intro: 'From console.twilio.com → Account Info.',
    notes: ['The from number must be a Twilio number you own.', 'Trial accounts can only message verified numbers.']
  },
  telegram: {
    intro: 'Message @BotFather on Telegram and use /newbot.',
    notes: ['Recipients are chat IDs, not usernames — your bot learns them once someone messages it first.']
  }
};

function emptyFormFor(providerType) {
  const form = { providerType, label: '' };
  // Channels set up through Connections have no fields to paste, so there is
  // no form to build for them.
  for (const field of PROVIDER_CREDENTIAL_FIELDS[providerType]?.fields ?? []) {
    form[field.key] = '';
  }
  return form;
}

// A channel whose credentials came from a sign-in or a demo. Shown so it can
// be seen and removed, but without a paste form it has no fields for.
function ConnectionManaged({ type, credentials }) {
  const label = MESSAGE_CAPABILITIES[type]?.label ?? type;

  return (
    <div>
      <div className="provider-help">
        <strong>{label} is set up from the Channels screen.</strong>
        <ul>
          <li>There is nothing to paste — it comes from signing in to the platform, or from a demo.</li>
          <li>Remove it by disconnecting the account under Channels.</li>
        </ul>
      </div>

      <table className="data">
        <thead>
          <tr>
            <th>Label</th>
            <th>Source</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {credentials.map((credential) => (
            <tr key={credential.id}>
              <td>{credential.label}</td>
              <td>{credential.config?.demo ? <span className="pill warning">demo</span> : <span className="pill neutral">connected account</span>}</td>
              <td>
                <StatusPill credential={credential} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {credentials.length === 0 && <p className="muted">Nothing set up on {label} yet.</p>}
    </div>
  );
}

function StatusPill({ credential }) {
  if (!credential.lastTestStatus) return <span className="pill neutral">Untested</span>;
  if (credential.lastTestStatus === 'verified') return <span className="pill success">Verified</span>;
  return <span className="pill critical">Failed</span>;
}

export function Credentials() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [activeProvider, setActiveProvider] = useState('whatsapp');
  const [credentials, setCredentials] = useState(null);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => emptyFormFor('whatsapp'));
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState(null);
  const [testResult, setTestResult] = useState(null);

  const fields = PROVIDER_CREDENTIAL_FIELDS[activeProvider]?.fields ?? [];
  const help = PROVIDER_HELP[activeProvider];
  const isFormValid = form.label.trim().length > 0 && fields.every((field) => !field.required || String(form[field.key] ?? '').trim());

  const planIncludes = plan ? plan.allowedProviderTypes.includes(activeProvider) : true;

  function load() {
    api
      .get('/credentials')
      .then(setCredentials)
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);
  useEffect(() => {
    api
      .get('/billing')
      .then((billing) => setPlan(billing.plan))
      .catch(() => {});
  }, []);

  // Counts per tab, so it's obvious at a glance which channels are set up.
  const countsByProvider = useMemo(() => {
    const counts = {};
    for (const credential of credentials ?? []) {
      counts[credential.providerType] = (counts[credential.providerType] ?? 0) + 1;
    }
    return counts;
  }, [credentials]);

  const visible = (credentials ?? []).filter((credential) => credential.providerType === activeProvider);

  function switchProvider(providerType) {
    setActiveProvider(providerType);
    setForm(emptyFormFor(providerType));
    setError(null);
    setTestResult(null);
  }

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setTestResult(null);
    setSubmitting(true);
    try {
      await api.post('/credentials', { ...form, providerType: activeProvider });
      setForm(emptyFormFor(activeProvider));
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id) {
    setError(null);
    try {
      await api.del(`/credentials/${id}`);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleTest(id) {
    setError(null);
    setTestResult(null);
    setTestingId(id);
    try {
      const result = await api.post(`/credentials/${id}/test`);
      // Surface the provider's own words — "Invalid OAuth access token" tells
      // you far more than a red pill does.
      setTestResult({ id, ...result });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setTestingId(null);
    }
  }

  // The four token channels always have a tab, because you can add one. Any
  // other channel appears only once it actually has credentials, which is when
  // it becomes something you might need to look at or remove.
  const managedElsewhere = [...new Set((credentials ?? []).map((credential) => credential.providerType))].filter(
    (type) => !TEMPLATE_PROVIDER_TYPES.includes(type)
  );
  const tabs = [...TEMPLATE_PROVIDER_TYPES, ...managedElsewhere];
  const isTokenChannel = TEMPLATE_PROVIDER_TYPES.includes(activeProvider);

  return (
    <div>
      <p className="muted">The accounts CIF sends through. Secrets are encrypted and never shown in full again after you save them.</p>

      <div className="tab-bar">
        {tabs.map((type) => (
          <button key={type} type="button" className={type === activeProvider ? 'active' : ''} onClick={() => switchProvider(type)}>
            {MESSAGE_CAPABILITIES[type]?.label ?? type}
            {countsByProvider[type] ? <span className="tab-count">{countsByProvider[type]}</span> : null}
          </button>
        ))}
      </div>

      {error && <p className="form-error">{error}</p>}

      {!isTokenChannel && (
        <ConnectionManaged type={activeProvider} credentials={visible} />
      )}

      {isTokenChannel && !planIncludes && (
        <p className="form-error">
          Your {plan?.name} plan doesn&apos;t include {TEMPLATE_CAPABILITIES[activeProvider].label}. You can still view any existing
          credentials, but adding one is blocked until you upgrade.
        </p>
      )}

      {isTokenChannel && (
      <div className="provider-help">
        <strong>{help.intro}</strong>
        <ul>
          {help.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>
      )}

      {isTokenChannel && (
        <>
      <table className="data">
        <thead>
          <tr>
            <th>Label</th>
            {fields
              .filter((field) => !field.secret)
              .map((field) => (
                <th key={field.key}>{field.label}</th>
              ))}
            <th>Secrets</th>
            <th>Status</th>
            {isAdmin && <th></th>}
          </tr>
        </thead>
        <tbody>
          {visible.map((credential) => (
            <tr key={credential.id}>
              <td>{credential.label}</td>
              {fields
                .filter((field) => !field.secret)
                .map((field) => (
                  <td key={field.key} className="mono">
                    {credential.config?.[field.key] || '—'}
                  </td>
                ))}
              <td className="mono">{Object.values(credential.secretPreviews ?? {}).join(' ') || '—'}</td>
              <td>
                <StatusPill credential={credential} />
              </td>
              {isAdmin && (
                <td>
                  <button type="button" className="btn link" onClick={() => handleTest(credential.id)} disabled={testingId === credential.id}>
                    {testingId === credential.id ? 'Testing…' : 'Test'}
                  </button>{' '}
                  <button type="button" className="btn link danger" onClick={() => handleDelete(credential.id)}>
                    Delete
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {visible.length === 0 && (
        <p className="muted">No {TEMPLATE_CAPABILITIES[activeProvider].label} credentials yet.</p>
      )}

      {testResult && (
        <p className={testResult.status === 'verified' ? 'form-success' : 'form-error'}>
          {testResult.status === 'verified'
            ? `Verified${testResult.detail?.verifiedName ? ` — ${testResult.detail.verifiedName}` : ''}${
                testResult.detail?.username ? ` — @${testResult.detail.username}` : ''
              }`
            : `Failed — ${testResult.detail?.message ?? 'unknown error'}`}
        </p>
      )}

      {isAdmin && (
        <form className="credential-form" onSubmit={handleCreate}>
          <h3>Add a {TEMPLATE_CAPABILITIES[activeProvider].label} credential</h3>

          <div className="form-grid">
            <label className="field">
              <span>Label</span>
              <input
                type="text"
                placeholder="e.g. Support Line"
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
              />
            </label>

            {fields.map((field) => (
              <label className="field" key={field.key}>
                <span>
                  {field.label}
                  {!field.required && ' (optional)'}
                </span>
                <input
                  type={field.secret ? 'password' : 'text'}
                  autoComplete={field.secret ? 'new-password' : 'off'}
                  value={form[field.key] ?? ''}
                  onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                />
              </label>
            ))}
          </div>

          <button type="submit" className="btn primary" disabled={submitting || !isFormValid || !planIncludes}>
            {submitting ? 'Saving…' : `+ Add ${TEMPLATE_CAPABILITIES[activeProvider].label} credential`}
          </button>
        </form>
      )}
        </>
      )}
    </div>
  );
}
