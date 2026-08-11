import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

const TABS = ['General', 'Appearance', 'Users & Access', 'Notifications', 'Developer', 'Data & Backup', 'Audit Log'];

function UsersAndAccess() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ email: '', password: '', role: 'viewer' });
  const [submitting, setSubmitting] = useState(false);

  const isAdmin = currentUser.role === 'admin';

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
        <button type="submit" className="btn primary" disabled={submitting}>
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
      <h2>Settings</h2>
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

      {activeTab === 'Users & Access' ? <UsersAndAccess /> : <p className="muted">Not built yet — see the design spec for this tab.</p>}
    </div>
  );
}
