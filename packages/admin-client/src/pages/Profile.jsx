import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

function initials(profile) {
  const source = profile.name?.trim() || profile.email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

export function Profile() {
  const { refreshUser } = useAuth();

  const [profile, setProfile] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [passwordError, setPasswordError] = useState(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  function load() {
    api
      .get('/profile')
      .then((data) => {
        setProfile(data);
        setName(data.name ?? '');
      })
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);

  if (error && !profile) return <p className="form-error">{error}</p>;
  if (!profile) return <p className="muted">Loading…</p>;

  async function handleSaveDetails(event) {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const updated = await api.patch('/profile', { name });
      setProfile(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      // The topbar shows this name, so refresh the session user too.
      await refreshUser();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword(event) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);

    if (passwords.newPassword !== passwords.confirmPassword) {
      setPasswordError("The new passwords don't match.");
      return;
    }

    setChangingPassword(true);
    try {
      await api.post('/profile/password', {
        currentPassword: passwords.currentPassword,
        newPassword: passwords.newPassword
      });
      setPasswords({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordSaved(true);
      setTimeout(() => setPasswordSaved(false), 3000);
    } catch (err) {
      setPasswordError(err.message);
    } finally {
      setChangingPassword(false);
    }
  }

  const passwordValid =
    passwords.currentPassword.length > 0 && passwords.newPassword.length >= 8 && passwords.confirmPassword.length > 0;

  return (
    <div>

      <div className="profile-header">
        <span className="avatar xl">{initials(profile)}</span>
        <div>
          <div className="profile-header-name">{profile.name?.trim() || profile.email}</div>
          <div className="muted">{profile.email}</div>
          <div className="profile-header-meta">
            {profile.isPlatformSuperadmin ? (
              <span className="pill warning">superadmin</span>
            ) : (
              <span className="pill neutral">{profile.role}</span>
            )}
            {profile.organization && <span className="muted">{profile.organization.name}</span>}
          </div>
        </div>
      </div>

      <div className="two-col">
        <div>
          <h3>Details</h3>
          {error && <p className="form-error">{error}</p>}
          {saved && <p className="form-success">Saved.</p>}

          <form className="stacked-form" onSubmit={handleSaveDetails}>
            <label className="field">
              <span>Display name</span>
              <input type="text" value={name} placeholder="e.g. Nilesh Chikhle" onChange={(e) => setName(e.target.value)} />
            </label>

            <label className="field">
              <span>Email</span>
              <input type="email" value={profile.email} disabled />
              <span className="field-hint">Your email is your sign-in identifier and can&apos;t be changed here.</span>
            </label>

            <label className="field">
              <span>Role</span>
              <input type="text" value={profile.isPlatformSuperadmin ? 'superadmin' : profile.role} disabled />
              <span className="field-hint">Only another admin can change your role.</span>
            </label>

            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save details'}
            </button>
          </form>
        </div>

        <div>
          <h3>Change password</h3>
          {passwordError && <p className="form-error">{passwordError}</p>}
          {passwordSaved && <p className="form-success">Password changed.</p>}

          <form className="stacked-form" onSubmit={handleChangePassword}>
            <label className="field">
              <span>Current password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={passwords.currentPassword}
                onChange={(e) => setPasswords({ ...passwords, currentPassword: e.target.value })}
              />
            </label>

            <label className="field">
              <span>New password (min 8 characters)</span>
              <input
                type="password"
                autoComplete="new-password"
                value={passwords.newPassword}
                onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })}
              />
            </label>

            <label className="field">
              <span>Confirm new password</span>
              <input
                type="password"
                autoComplete="new-password"
                value={passwords.confirmPassword}
                onChange={(e) => setPasswords({ ...passwords, confirmPassword: e.target.value })}
              />
            </label>

            <button type="submit" className="btn primary" disabled={changingPassword || !passwordValid}>
              {changingPassword ? 'Changing…' : 'Change password'}
            </button>
          </form>

          <h3>Account</h3>
          <div className="kv-list">
            <div className="kv-row">
              <span className="k">Last sign-in</span>
              <span className="v">{profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString() : '—'}</span>
            </div>
            <div className="kv-row">
              <span className="k">Member since</span>
              <span className="v">{new Date(profile.createdAt).toLocaleDateString()}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
