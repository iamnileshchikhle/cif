import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PersonOutlined from '@mui/icons-material/PersonOutlined';
import LogoutOutlined from '@mui/icons-material/LogoutOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useAuth } from '../context/AuthContext.jsx';

function initials(user) {
  const source = user.name?.trim() || user.email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}

export function ProfileMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  // Close on an outside click or Escape — a dropdown that can only be closed
  // by picking something from it is a trap.
  useEffect(() => {
    if (!open) return undefined;

    function onPointerDown(event) {
      if (!containerRef.current?.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  function go(path) {
    setOpen(false);
    navigate(path);
  }

  return (
    <div className="profile-menu" ref={containerRef}>
      <button
        type="button"
        className="profile-trigger"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className="avatar">{initials(user)}</span>
        <span className="profile-trigger-text">
          <span className="profile-name">{user.name?.trim() || user.email}</span>
          <span className="profile-role">{user.isPlatformSuperadmin ? 'superadmin' : user.role}</span>
        </span>
        <ExpandMore fontSize="small" className={open ? 'chevron open' : 'chevron'} />
      </button>

      {open && (
        <div className="profile-dropdown" role="menu">
          <div className="profile-dropdown-header">
            <span className="avatar large">{initials(user)}</span>
            <div>
              <div className="profile-name">{user.name?.trim() || 'No name set'}</div>
              <div className="profile-email">{user.email}</div>
            </div>
          </div>

          <button type="button" role="menuitem" onClick={() => go('/profile')}>
            <PersonOutlined fontSize="small" />
            <span>Your profile</span>
          </button>

          {!user.isPlatformSuperadmin && (
            <button type="button" role="menuitem" onClick={() => go('/settings')}>
              <SettingsOutlined fontSize="small" />
              <span>Settings</span>
            </button>
          )}

          <button type="button" role="menuitem" className="danger" onClick={logout}>
            <LogoutOutlined fontSize="small" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
}
