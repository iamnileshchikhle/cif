import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

const EMPTY_FORM = { label: '', accessToken: '', phoneNumberId: '', verifyToken: '' };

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
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState(null);

  function load() {
    api
      .get('/credentials')
      .then(setCredentials)
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  async function handleCreate(event) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/credentials', { providerType: 'whatsapp', ...form });
      setForm(EMPTY_FORM);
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
      <p className="muted">WhatsApp access tokens are encrypted at rest and never shown in full after creation.</p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Label</th>
            <th>Provider</th>
            <th>Phone number ID</th>
            <th>Token</th>
            <th>Status</th>
            {isAdmin && <th></th>}
          </tr>
        </thead>
        <tbody>
          {(credentials ?? []).map((credential) => (
            <tr key={credential.id}>
              <td>{credential.label}</td>
              <td>{credential.providerType}</td>
              <td>{credential.phoneNumberId}</td>
              <td className="mono">{credential.accessTokenPreview}</td>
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
          <input
            type="text"
            placeholder="Label (e.g. Support Line)"
            value={form.label}
            onChange={(event) => setForm({ ...form, label: event.target.value })}
            required
          />
          <input
            type="text"
            placeholder="Access token"
            value={form.accessToken}
            onChange={(event) => setForm({ ...form, accessToken: event.target.value })}
            required
          />
          <input
            type="text"
            placeholder="Phone number ID"
            value={form.phoneNumberId}
            onChange={(event) => setForm({ ...form, phoneNumberId: event.target.value })}
            required
          />
          <input
            type="text"
            placeholder="Verify token (optional)"
            value={form.verifyToken}
            onChange={(event) => setForm({ ...form, verifyToken: event.target.value })}
          />
          <button type="submit" className="btn primary" disabled={submitting}>
            + Add credential
          </button>
        </form>
      )}
    </div>
  );
}
