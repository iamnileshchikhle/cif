import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { AppearanceProvider } from './context/AppearanceContext.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AppShell } from './layout/AppShell.jsx';
import { Login } from './pages/Login.jsx';
import { Signup } from './pages/Signup.jsx';
import { Home } from './pages/Home.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { Inbox } from './pages/Inbox.jsx';
import { Flows } from './pages/Flows.jsx';
import { Connections } from './pages/Connections.jsx';
import { ConnectionProfile } from './pages/ConnectionProfile.jsx';
import { Credentials } from './pages/Credentials.jsx';
import { Templates } from './pages/Templates.jsx';
import { Compose } from './pages/Compose.jsx';
import { Messages } from './pages/Messages.jsx';
import { Webhooks } from './pages/Webhooks.jsx';
import { Settings } from './pages/Settings.jsx';
import { Profile } from './pages/Profile.jsx';
import { PlatformAdmin } from './pages/PlatformAdmin.jsx';
import './App.css';

// A profile link kept its id, so the redirect has to carry it across.
function RedirectToChannel() {
  const { id } = useParams();
  return <Navigate to={`/channels/${id}`} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppearanceProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route element={<ProtectedRoute />}>
              <Route element={<AppShell />}>
                <Route index element={<Home />} />
                <Route path="dashboard" element={<Dashboard />} />
                <Route path="inbox" element={<Inbox />} />
                <Route path="flows" element={<Flows />} />
                <Route path="channels" element={<Connections />} />
                <Route path="channels/:id" element={<ConnectionProfile />} />
                {/* The old paths are kept as redirects: they are bookmarked,
                    they are in the help widget, and breaking a URL to rename a
                    screen is a cost paid by the user for our tidiness. */}
                <Route path="connections" element={<Navigate to="/channels" replace />} />
                <Route path="connections/:id" element={<RedirectToChannel />} />
                <Route path="providers" element={<Navigate to="/channels" replace />} />
                <Route path="credentials" element={<Credentials />} />
                <Route path="templates" element={<Templates />} />
                <Route path="compose" element={<Compose />} />
                <Route path="messages" element={<Messages />} />
                <Route path="webhooks" element={<Webhooks />} />
                <Route path="settings" element={<Settings />} />
                {/* Not in the sidebar — reached from the profile menu, and
                    available to superadmins who have no org-scoped screens. */}
                <Route path="profile" element={<Profile />} />
                <Route path="platform" element={<PlatformAdmin />} />
              </Route>
            </Route>
          </Routes>
        </AppearanceProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
