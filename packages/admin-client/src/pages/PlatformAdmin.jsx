import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';

function StatusPill({ status }) {
  if (status === 'active') return <span className="pill success">Active</span>;
  if (status === 'trialing') return <span className="pill warning">Trialing</span>;
  if (status === 'past_due') return <span className="pill warning">Past due</span>;
  return <span className="pill critical">Suspended</span>;
}

export function PlatformAdmin() {
  const { user } = useAuth();
  const [organizations, setOrganizations] = useState(null);
  const [plans, setPlans] = useState([]);
  const [error, setError] = useState(null);
  const [pendingId, setPendingId] = useState(null);

  function load() {
    api
      .get('/platform/organizations')
      .then(setOrganizations)
      .catch((err) => setError(err.message));
  }

  useEffect(load, []);
  useEffect(() => {
    api.get('/plans').then(setPlans).catch(() => {});
  }, []);

  if (!user.isPlatformSuperadmin) {
    return (
      <div>
        <h2>Platform Admin</h2>
        <p className="muted">This area is only available to platform superadmins.</p>
      </div>
    );
  }

  async function update(id, body) {
    setError(null);
    setPendingId(id);
    try {
      await api.patch(`/platform/organizations/${id}`, body);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div>
      <h2>Platform Admin</h2>
      <p className="muted">Every organization on this deployment. Suspending one blocks its writes immediately; existing data stays readable.</p>

      {error && <p className="form-error">{error}</p>}

      <table className="data">
        <thead>
          <tr>
            <th>Organization</th>
            <th>Plan</th>
            <th>Status</th>
            <th>Users</th>
            <th>Creds</th>
            <th>Templates</th>
            <th>Created</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {(organizations ?? []).map((organization) => (
            <tr key={organization.id}>
              <td>{organization.name}</td>
              <td>
                <select
                  value={organization.plan?.key ?? ''}
                  disabled={pendingId === organization.id}
                  onChange={(event) => update(organization.id, { planKey: event.target.value })}
                >
                  {!organization.plan && <option value="">No plan</option>}
                  {plans.map((plan) => (
                    <option key={plan.key} value={plan.key}>
                      {plan.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <StatusPill status={organization.subscriptionStatus} />
              </td>
              <td className="mono">{organization.counts.users}</td>
              <td className="mono">{organization.counts.credentials}</td>
              <td className="mono">{organization.counts.templates}</td>
              <td className="mono">{new Date(organization.createdAt).toLocaleDateString()}</td>
              <td>
                {organization.subscriptionStatus === 'canceled' ? (
                  <button
                    type="button"
                    className="btn link"
                    disabled={pendingId === organization.id}
                    onClick={() => update(organization.id, { subscriptionStatus: 'active' })}
                  >
                    Reactivate
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn link danger"
                    disabled={pendingId === organization.id}
                    onClick={() => update(organization.id, { subscriptionStatus: 'canceled' })}
                  >
                    Suspend
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
