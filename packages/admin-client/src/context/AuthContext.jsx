import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/auth/me')
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email, password) => {
    const loggedInUser = await api.post('/auth/login', { email, password });
    setUser(loggedInUser);
    return loggedInUser;
  }, []);

  const signup = useCallback(async ({ orgName, email, password, planKey }) => {
    const newUser = await api.post('/auth/signup', { orgName, email, password, planKey });
    setUser(newUser);
    return newUser;
  }, []);

  const logout = useCallback(async () => {
    await api.post('/auth/logout');
    setUser(null);
  }, []);

  // Called after the user edits their own profile, so the topbar picks up the
  // new display name without a page reload.
  const refreshUser = useCallback(async () => {
    const current = await api.get('/auth/me');
    setUser(current);
    return current;
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, signup, logout, refreshUser }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
