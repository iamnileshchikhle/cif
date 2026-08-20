import { useEffect, useState } from 'react';
import { TEMPLATE_PROVIDER_TYPES, TEMPLATE_CAPABILITIES } from 'cif/template-capabilities';
import { useAuth } from '../context/AuthContext.jsx';
import { useAppearance } from '../context/AppearanceContext.jsx';
import { api } from '../api/client.js';

// Shared by the General / Appearance / Notifications tabs, which are all
// just key-value settings groups behind the same endpoint.
function useSettingsGroup(group) {
  const [values, setValues] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api
      .get(`/settings/${group}`)
      .then(setValues)
      .catch((err) => setError(err.message));
  }, [group]);

  async function save(next) {
    setError(null);
    setSaving(true);
    setSaved(false);
    try {
      const result = await api.put(`/settings/${group}`, next ?? values);
      setValues(result);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      return result;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setSaving(false);
    }
  }

  return { values, setValues, save, error, saving, saved };
}

function General() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const { values, setValues, save, error, saving, saved } = useSettingsGroup('general');

  if (!values) return error ? <p className="form-error">{error}</p> : null;

  return (
    <div>
      {error && <p className="form-error">{error}</p>}
      {saved && <p className="form-success">Saved.</p>}

      <div className="field" style={{ maxWidth: 320 }}>
        <label>Default provider</label>
        <select
          value={values.defaultProviderType}
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, defaultProviderType: e.target.value })}
        >
          {TEMPLATE_PROVIDER_TYPES.map((type) => (
            <option key={type} value={type}>
              {TEMPLATE_CAPABILITIES[type].label}
            </option>
          ))}
        </select>
      </div>

      <div className="field" style={{ maxWidth: 320 }}>
        <label>Request timeout (ms)</label>
        <input
          type="number"
          min="1000"
          value={values.requestTimeoutMs}
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, requestTimeoutMs: Number(e.target.value) })}
        />
      </div>

      <div className="field" style={{ maxWidth: 320 }}>
        <label>Support email</label>
        <input
          type="email"
          value={values.supportEmail}
          placeholder="support@yourcompany.com"
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, supportEmail: e.target.value })}
        />
        <span className="field-hint">
          Where the help widget sends people when it has no answer. Left blank, it tells them to ask an admin instead.
        </span>
      </div>

      {isAdmin && (
        <button type="button" className="btn primary" onClick={() => save()} disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      )}
    </div>
  );
}

function Appearance() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const { refresh } = useAppearance();
  const { values, setValues, save, error, saving, saved } = useSettingsGroup('appearance');

  if (!values) return error ? <p className="form-error">{error}</p> : null;

  async function handleSave() {
    const result = await save();
    if (result) refresh(); // re-apply across the whole console immediately
  }

  return (
    <div>
      <p className="muted">Branding applies to everyone in your organization. Theme is applied as soon as you save.</p>

      {error && <p className="form-error">{error}</p>}
      {saved && <p className="form-success">Saved — appearance updated.</p>}

      <div className="field" style={{ maxWidth: 320 }}>
        <label>Product name</label>
        <input
          type="text"
          value={values.productName}
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, productName: e.target.value })}
        />
      </div>

      <div className="field">
        <label>Theme</label>
        <div className="toolbar">
          {['light', 'dark', 'system'].map((option) => (
            <button
              key={option}
              type="button"
              className={`chip${values.theme === option ? ' active' : ''}`}
              disabled={!isAdmin}
              onClick={() => setValues({ ...values, theme: option })}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <div className="form-grid">
        <div className="field">
          <label>Accent colour</label>
          <input
            type="color"
            value={values.accentColor}
            disabled={!isAdmin}
            onChange={(e) => setValues({ ...values, accentColor: e.target.value })}
          />
        </div>
        <div className="field">
          <label>Background colour</label>
          <div className="toolbar">
            <input
              type="color"
              value={values.backgroundColor || '#f2f3f5'}
              disabled={!isAdmin}
              onChange={(e) => setValues({ ...values, backgroundColor: e.target.value })}
            />
            {values.backgroundColor ? (
              <button type="button" className="btn link" disabled={!isAdmin} onClick={() => setValues({ ...values, backgroundColor: '' })}>
                Follow theme
              </button>
            ) : (
              <span className="muted">Following the theme</span>
            )}
          </div>
        </div>
      </div>

      <div className="field">
        <label>Background</label>
        <div className="toolbar">
          {['solid', 'image'].map((mode) => (
            <button
              key={mode}
              type="button"
              className={`chip${values.backgroundMode === mode ? ' active' : ''}`}
              disabled={!isAdmin}
              onClick={() => setValues({ ...values, backgroundMode: mode })}
            >
              {mode === 'solid' ? 'Solid colour' : 'Image'}
            </button>
          ))}
        </div>
      </div>

      {values.backgroundMode === 'image' && (
        <div className="field">
          <label>Background image URL</label>
          <input
            type="url"
            placeholder="https://example.com/background.jpg"
            value={values.backgroundImageUrl}
            disabled={!isAdmin}
            onChange={(e) => setValues({ ...values, backgroundImageUrl: e.target.value })}
          />
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label>Logo URL</label>
          <input
            type="url"
            placeholder="https://example.com/logo.png"
            value={values.logoUrl}
            disabled={!isAdmin}
            onChange={(e) => setValues({ ...values, logoUrl: e.target.value })}
          />
        </div>
        <div className="field">
          <label>Favicon URL</label>
          <input
            type="url"
            placeholder="https://example.com/favicon.ico"
            value={values.faviconUrl}
            disabled={!isAdmin}
            onChange={(e) => setValues({ ...values, faviconUrl: e.target.value })}
          />
        </div>
      </div>

      <p className="muted">
        Logo and favicon are referenced by URL — file uploads would need object storage, which this deployment doesn&apos;t have yet.
      </p>

      {isAdmin && (
        <button type="button" className="btn primary" onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save appearance'}
        </button>
      )}
    </div>
  );
}

function Notifications() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const { values, setValues, save, error, saving, saved } = useSettingsGroup('notifications');

  if (!values) return error ? <p className="form-error">{error}</p> : null;

  return (
    <div>
      {error && <p className="form-error">{error}</p>}
      {saved && <p className="form-success">Saved.</p>}

      <div className="field" style={{ maxWidth: 360 }}>
        <label>Alert email</label>
        <input
          type="email"
          placeholder="ops@yourcompany.com"
          value={values.alertEmail}
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, alertEmail: e.target.value })}
        />
      </div>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={values.notifyOnFailure}
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, notifyOnFailure: e.target.checked })}
        />
        <span>Alert when a message fails to send</span>
      </label>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={values.notifyOnWebhookError}
          disabled={!isAdmin}
          onChange={(e) => setValues({ ...values, notifyOnWebhookError: e.target.checked })}
        />
        <span>Alert on webhook processing errors</span>
      </label>

      <p className="muted">
        Alerts are sent over your own configured Email credential, so one must exist on the Credentials screen for them to arrive.
        Webhook alerts cover an incoming payload CIF can&apos;t read, an outgoing delivery that runs out of retries, and an endpoint
        being disabled — the cases where events are lost silently. Repeats are grouped into one email every 30 minutes.
      </p>

      {isAdmin && (
        <button type="button" className="btn primary" onClick={() => save()} disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      )}
    </div>
  );
}

function DataAndBackup() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!isAdmin) return <p className="muted">Only admins can export or import data.</p>;

  async function handleExport() {
    setError(null);
    setBusy(true);
    try {
      const data = await api.get('/settings/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `cif-export-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const parsed = JSON.parse(await file.text());
      setResult(await api.post('/settings/import', parsed));
    } catch (err) {
      setError(err.message.includes('JSON') ? 'That file isn\'t valid JSON.' : err.message);
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  }

  return (
    <div>
      <p className="muted">Move templates and settings between environments. Exports never include secrets.</p>

      {error && <p className="form-error">{error}</p>}
      {result && (
        <p className="form-success">
          Imported {result.templatesImported} template(s), skipped {result.templatesSkipped}. {result.note}
        </p>
      )}

      <div className="detail-actions">
        <button type="button" className="btn primary" onClick={handleExport} disabled={busy}>
          Export JSON
        </button>
        <label className="btn" style={{ cursor: 'pointer' }}>
          Import JSON
          <input type="file" accept="application/json" onChange={handleImport} style={{ display: 'none' }} />
        </label>
      </div>

      <p className="muted">
        Provider credentials are listed in an export for reference but their secrets are excluded, so they must be re-entered by hand
        after importing.
      </p>
    </div>
  );
}

function AuditLogTab() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isAdmin) return;
    api
      .get('/settings/audit')
      .then((data) => setEntries(data.entries))
      .catch((err) => setError(err.message));
  }, [isAdmin]);

  if (!isAdmin) return <p className="muted">Only admins can view the audit log.</p>;

  return (
    <div>
      <p className="muted">Who changed what, newest first. Recorded automatically for credentials, users, billing, API keys, and settings.</p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>When</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Summary</th>
          </tr>
        </thead>
        <tbody>
          {(entries ?? []).map((entry) => (
            <tr key={entry._id}>
              <td className="mono">{new Date(entry.createdAt).toLocaleString()}</td>
              <td>
                {entry.actorEmail ?? 'unknown'}
                {entry.viaApiKey && <span className="pill neutral">API key</span>}
              </td>
              <td className="mono">{entry.action}</td>
              <td>{entry.summary}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {entries?.length === 0 && <p className="muted">Nothing recorded yet.</p>}
    </div>
  );
}

const TABS = ['General', 'Appearance', 'Users & Access', 'Billing & Plan', 'Notifications', 'Developer', 'Data & Backup', 'Audit Log'];

function Developer() {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser.role === 'admin';

  const [keys, setKeys] = useState(null);
  const [label, setLabel] = useState('');
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState(null);
  const [copied, setCopied] = useState(false);

  function load() {
    api
      .get('/api-keys')
      .then(setKeys)
      .catch((err) => setError(err.message));
  }

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin]);

  if (!isAdmin) {
    return <p className="muted">Only admins can manage API keys.</p>;
  }

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const created = await api.post('/api-keys', { label });
      setNewKey(created.key);
      setCopied(false);
      setLabel('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id) {
    setError(null);
    try {
      await api.del(`/api-keys/${id}`);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <p className="muted">
        API keys let your own systems call the CIF API without a browser session. Send one as{' '}
        <code>Authorization: Bearer &lt;key&gt;</code>. These are separate from provider credentials.
      </p>

      {error && <p className="form-error">{error}</p>}

      {newKey && (
        <div className="new-key-panel">
          <div className="field">
            <label>Your new API key — copy it now</label>
            <div className="box mono">{newKey}</div>
          </div>
          <p className="muted">This is the only time it will be shown. If you lose it, revoke the key and create another.</p>
          <div className="detail-actions">
            <button
              type="button"
              className="btn primary"
              onClick={async () => {
                await navigator.clipboard.writeText(newKey).catch(() => {});
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy key'}
            </button>
            <button type="button" className="btn" onClick={() => setNewKey(null)}>
              Done
            </button>
          </div>
        </div>
      )}

      <table className="data">
        <thead>
          <tr>
            <th>Label</th>
            <th>Key</th>
            <th>Last used</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(keys ?? []).map((key) => (
            <tr key={key.id}>
              <td>{key.label}</td>
              <td className="mono">{key.keyPreview}</td>
              <td className="mono">{key.lastUsedAt ? new Date(key.lastUsedAt).toLocaleString() : 'never'}</td>
              <td>{key.revokedAt ? <span className="pill critical">Revoked</span> : <span className="pill success">Active</span>}</td>
              <td>
                {!key.revokedAt && (
                  <button type="button" className="btn link danger" onClick={() => handleRevoke(key.id)}>
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {keys?.length === 0 && <p className="muted">No API keys yet.</p>}

      <form className="inline-form" onSubmit={handleCreate}>
        <input type="text" placeholder="Label (e.g. CI pipeline)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <button type="submit" className="btn primary" disabled={creating || !label.trim()}>
          + Create API key
        </button>
      </form>
    </div>
  );
}

function formatPrice(cents) {
  if (cents === null || cents === undefined) return 'Custom pricing';
  if (cents === 0) return 'Free';
  return `$${(cents / 100).toFixed(0)}/mo`;
}

function formatLimit(value, unit) {
  return value === null ? `Unlimited ${unit}` : `${value.toLocaleString()} ${unit}`;
}

function BillingAndPlan() {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser.role === 'admin';

  const [billing, setBilling] = useState(null);
  const [plans, setPlans] = useState([]);
  const [selectedPlanKey, setSelectedPlanKey] = useState('');
  const [error, setError] = useState(null);
  const [changingPlan, setChangingPlan] = useState(false);

  function load() {
    api.get('/billing').then(setBilling).catch((err) => setError(err.message));
    api.get('/plans').then(setPlans).catch(() => {});
  }

  useEffect(load, []);

  async function handleChangePlan(event) {
    event.preventDefault();
    setError(null);
    setChangingPlan(true);
    try {
      await api.patch('/billing', { planKey: selectedPlanKey });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setChangingPlan(false);
    }
  }

  if (!billing) {
    return error ? <p className="form-error">{error}</p> : null;
  }

  const { plan } = billing;

  return (
    <div>
      {error && <p className="form-error">{error}</p>}

      <div className="kv-list" style={{ maxWidth: 420 }}>
        <div className="kv-row">
          <span className="k">Plan</span>
          <span className="v">{plan ? plan.name : 'No plan'}</span>
        </div>
        <div className="kv-row">
          <span className="k">Price</span>
          <span className="v">{plan ? formatPrice(plan.priceMonthlyCents) : '—'}</span>
        </div>
        <div className="kv-row">
          <span className="k">Status</span>
          <span className="v">
            {billing.subscriptionStatus}
            {billing.trialEndsAt && billing.subscriptionStatus === 'trialing'
              ? ` · trial ends ${new Date(billing.trialEndsAt).toLocaleDateString()}`
              : ''}
          </span>
        </div>
        <div className="kv-row">
          <span className="k">Channels</span>
          <span className="v">{plan ? plan.allowedProviderTypes.join(', ') : '—'}</span>
        </div>
        <div className="kv-row">
          <span className="k">Users</span>
          <span className="v">{plan ? formatLimit(plan.maxUsers, 'users') : '—'}</span>
        </div>
        <div className="kv-row">
          <span className="k">Messages / month</span>
          <span className="v">{plan ? formatLimit(plan.maxMessagesPerMonth, 'messages') : '—'}</span>
        </div>
      </div>

      <p className="muted" style={{ marginTop: '0.9rem' }}>
        Usage isn't tracked yet — that needs the Messages screen, still on the build list.
      </p>

      {isAdmin && (
        <form className="inline-form" onSubmit={handleChangePlan}>
          <select value={selectedPlanKey || plan?.key || ''} onChange={(event) => setSelectedPlanKey(event.target.value)}>
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} — {formatPrice(p.priceMonthlyCents)}
              </option>
            ))}
          </select>
          <button type="submit" className="btn primary" disabled={changingPlan}>
            Change plan
          </button>
        </form>
      )}
    </div>
  );
}

function UsersAndAccess() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ email: '', password: '', role: 'viewer' });
  const [submitting, setSubmitting] = useState(false);

  const isAdmin = currentUser.role === 'admin';
  const isFormValid = form.email.trim().length > 0 && form.password.length >= 8;

  function loadUsers() {
    api
      .get('/users')
      .then(setUsers)
      .catch((err) => setError(err.message));
  }

  useEffect(() => {
    if (isAdmin) loadUsers();
  }, [isAdmin]);

  if (!isAdmin) {
    return <p className="muted">Only admins can manage users.</p>;
  }

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/users', form);
      setForm({ email: '', password: '', role: 'viewer' });
      loadUsers();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(id) {
    setError(null);
    try {
      await api.del(`/users/${id}`);
      loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Email</th>
            <th>Role</th>
            <th>Last login</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(users ?? []).map((user) => (
            <tr key={user._id}>
              <td>{user.email}</td>
              <td>{user.role}</td>
              <td>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : '—'}</td>
              <td>
                {user._id !== currentUser.id && (
                  <button type="button" className="btn link danger" onClick={() => handleRemove(user._id)}>
                    Remove
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form className="inline-form" onSubmit={handleCreate}>
        <input
          type="email"
          placeholder="Email"
          value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })}
          required
        />
        <input
          type="password"
          placeholder="Password (min 8 chars)"
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          minLength={8}
          required
        />
        <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
          <option value="viewer">viewer</option>
          <option value="admin">admin</option>
        </select>
        <button type="submit" className="btn primary" disabled={submitting || !isFormValid}>
          + Add user
        </button>
      </form>
    </div>
  );
}

export function Settings() {
  const [activeTab, setActiveTab] = useState('Users & Access');

  return (
    <div>
      <div className="tab-bar">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            className={tab === activeTab ? 'active' : ''}
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </button>
        ))}
      </div>

      {activeTab === 'General' && <General />}
      {activeTab === 'Appearance' && <Appearance />}
      {activeTab === 'Users & Access' && <UsersAndAccess />}
      {activeTab === 'Billing & Plan' && <BillingAndPlan />}
      {activeTab === 'Notifications' && <Notifications />}
      {activeTab === 'Developer' && <Developer />}
      {activeTab === 'Data & Backup' && <DataAndBackup />}
      {activeTab === 'Audit Log' && <AuditLogTab />}
    </div>
  );
}
