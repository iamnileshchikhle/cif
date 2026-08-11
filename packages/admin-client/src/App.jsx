import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AppShell } from './layout/AppShell.jsx';
import { Login } from './pages/Login.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { Credentials } from './pages/Credentials.jsx';
import { Settings } from './pages/Settings.jsx';
import { ComingSoon } from './pages/ComingSoon.jsx';
import './App.css';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<AppShell />}>
              <Route index element={<Dashboard />} />
              <Route path="providers" element={<ComingSoon title="Providers" />} />
              <Route path="credentials" element={<Credentials />} />
              <Route path="templates" element={<ComingSoon title="Templates" />} />
              <Route path="compose" element={<ComingSoon title="Compose" />} />
              <Route path="messages" element={<ComingSoon title="Messages" />} />
              <Route path="webhooks" element={<ComingSoon title="Webhooks" />} />
              <Route path="settings" element={<Settings />} />
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
