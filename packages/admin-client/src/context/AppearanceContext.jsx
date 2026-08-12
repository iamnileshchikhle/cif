import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from './AuthContext.jsx';

const AppearanceContext = createContext(null);

const FALLBACK = {
  theme: 'system',
  accentColor: '#0f7d79',
  backgroundMode: 'solid',
  backgroundColor: '',
  backgroundImageUrl: '',
  logoUrl: '',
  faviconUrl: '',
  productName: 'CIF Admin'
};

function applyToDocument(appearance) {
  const root = document.documentElement;

  // Resolve "system" against the OS preference rather than leaving it unset,
  // so the value we apply is always concrete.
  const resolved =
    appearance.theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : appearance.theme;

  root.setAttribute('data-theme', resolved);
  root.style.setProperty('--accent', appearance.accentColor || FALLBACK.accentColor);

  if (appearance.backgroundMode === 'image' && appearance.backgroundImageUrl) {
    root.style.setProperty('--app-background-image', `url("${appearance.backgroundImageUrl}")`);
  } else {
    root.style.removeProperty('--app-background-image');
  }

  // Only override --paper when a colour was explicitly chosen. Setting it
  // unconditionally would beat the [data-theme="dark"] rule (inline styles
  // win) and leave dark mode with a light background.
  if (appearance.backgroundColor) {
    root.style.setProperty('--paper', appearance.backgroundColor);
  } else {
    root.style.removeProperty('--paper');
  }

  if (appearance.faviconUrl) {
    let link = document.querySelector("link[rel='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = appearance.faviconUrl;
  }

  document.title = appearance.productName || FALLBACK.productName;
}

export function AppearanceProvider({ children }) {
  const { user } = useAuth();
  const [appearance, setAppearance] = useState(FALLBACK);

  const refresh = useCallback(() => {
    // Appearance is per-organization, and a superadmin belongs to none — the
    // request would always 403, so don't make it.
    if (!user || user.isPlatformSuperadmin) return;
    api
      .get('/settings/appearance')
      .then((data) => setAppearance({ ...FALLBACK, ...data }))
      .catch(() => setAppearance(FALLBACK));
  }, [user]);

  useEffect(refresh, [refresh]);

  useEffect(() => {
    applyToDocument(appearance);
  }, [appearance]);

  // Keep "system" honest — follow the OS if it changes while the app is open.
  useEffect(() => {
    if (appearance.theme !== 'system') return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyToDocument(appearance);
    media.addEventListener('change', handler);
    return () => media.removeEventListener('change', handler);
  }, [appearance]);

  const value = useMemo(() => ({ appearance, setAppearance, refresh }), [appearance, refresh]);

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance() {
  const context = useContext(AppearanceContext);
  if (!context) throw new Error('useAppearance must be used within an AppearanceProvider');
  return context;
}
