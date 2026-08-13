import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { Footer } from '../layout/Footer.jsx';
import { api } from '../api/client.js';

function formatPrice(cents) {
  if (cents === null || cents === undefined) return 'Custom pricing';
  if (cents === 0) return 'Free';
  return `$${(cents / 100).toFixed(0)}/mo`;
}

export function Signup() {
  const { user, signup } = useAuth();
  const navigate = useNavigate();

  const [plans, setPlans] = useState([]);
  const [orgName, setOrgName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [planKey, setPlanKey] = useState('demo');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api
      .get('/plans')
      .then((data) => {
        setPlans(data);
        if (data.length > 0) setPlanKey(data[0].key);
      })
      .catch(() => {});
  }, []);

  if (user) {
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signup({ orgName, email, password, planKey });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-frame">
      <form className="login-card" onSubmit={handleSubmit} style={{ width: 360 }}>
        <div className="logo-mark">C</div>
        <h1>Start your CIF trial</h1>

        {error && <p className="form-error">{error}</p>}

        <label className="field">
          <span>Organization name</span>
          <input type="text" value={orgName} onChange={(event) => setOrgName(event.target.value)} required />
        </label>

        <label className="field">
          <span>Email</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required />
        </label>

        <label className="field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>

        <label className="field">
          <span>Plan</span>
          <select value={planKey} onChange={(event) => setPlanKey(event.target.value)}>
            {plans.map((plan) => (
              <option key={plan.key} value={plan.key}>
                {plan.name} — {formatPrice(plan.priceMonthlyCents)}
              </option>
            ))}
          </select>
        </label>

        <button type="submit" className="btn primary" disabled={submitting}>
          {submitting ? 'Creating your account…' : 'Create account'}
        </button>

        <Link className="foot-link" to="/login">
          Already have an account? Sign in
        </Link>
      </form>
      <Footer />
    </div>
  );
}
