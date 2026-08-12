import { useEffect, useState } from 'react';
import { TEMPLATE_CAPABILITIES, TEMPLATE_PROVIDER_TYPES } from 'cif/template-capabilities';
import { PROVIDER_CREDENTIAL_FIELDS } from 'cif/provider-credential-fields';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

function emptyFormFor(providerType) {
  const form = { providerType, label: '' };
  for (const field of PROVIDER_CREDENTIAL_FIELDS[providerType].fields) {
    form[field.key] = '';
  }
  return form;
}

function StatusPill({ credential }) {
  if (!credential.lastTestStatus) {
    return <span className="pill neutral">Untested</span>;
  }
  if (credential.lastTestStatus === 'verified') {
    return <span className="pill success">Verified</span>;
  }
  return <span className="pill critical">Failed</span>;
}

export function Credentials() {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';

  const [credentials, setCredentials] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(() => emptyFormFor('whatsapp'));
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState(null);

  const fieldsForForm = PROVIDER_CREDENTIAL_FIELDS[form.providerType].fields;
  const isFormValid = form.label.trim().length > 0 && fieldsForForm.every((field) => !field.required || String(form[field.key]).trim());

  function load() {
    api
      .get('/credentials')
      .then(setCredentials)
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  function handleProviderChange(providerType) {
    setForm(emptyFormFor(providerType));
  }

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/credentials', form);
      setForm(emptyFormFor(form.providerType));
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
    setTestingId(id);
    try {
      await api.post(`/credentials/${id}/test`);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setTestingId(null);
    }
  }

  return (
    <div>
      <h2>Credentials</h2>
      <p className="muted">Secret fields are encrypted at rest and never shown in full after creation.</p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Label</th>
            <th>Provider</th>
            <th>Status</th>
            {isAdmin && <th></th>}
          </tr>
        </thead>
        <tbody>
          {(credentials ?? []).map((credential) => (
            <tr key={credential.id}>
              <td>{credential.label}</td>
              <td>{TEMPLATE_CAPABILITIES[credential.providerType]?.label ?? credential.providerType}</td>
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

      {isAdmin && (
        <form className="inline-form" onSubmit={handleCreate}>
          <select value={form.providerType} onChange={(e) => handleProviderChange(e.target.value)}>
            {TEMPLATE_PROVIDER_TYPES.map((type) => (
              <option key={type} value={type}>
                {TEMPLATE_CAPABILITIES[type].label}
              </option>
            ))}
          </select>
          <input type="text" placeholder="Label (e.g. Support Line)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          {fieldsForForm.map((field) => (
            <input
              key={field.key}
              type={field.secret ? 'password' : 'text'}
              placeholder={field.label + (field.required ? '' : ' (optional)')}
              value={form[field.key]}
              onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
            />
          ))}
          <button type="submit" className="btn primary" disabled={submitting || !isFormValid}>
            + Add credential
          </button>
        </form>
      )}
    </div>
  );
}
