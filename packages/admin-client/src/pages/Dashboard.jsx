import { useAuth } from '../context/AuthContext.jsx';

export function Dashboard() {
  const { user } = useAuth();

  return (
    <div>
      <h2>Dashboard</h2>
      <p>Signed in as {user.email} ({user.role}).</p>
      <p className="muted">Send volume, delivery rate, and the event-bus activity feed land here once a provider is connected — see §5.1 of the design spec.</p>
    </div>
  );
}
