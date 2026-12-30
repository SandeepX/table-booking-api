import { useEffect } from 'react';
import { NavLink, Outlet, useNavigate, Link } from 'react-router-dom';
import { api } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { ROLE_LABELS } from '../utils/format';
import { LogoutIcon } from './icons';

export function Layout() {
  const { user, role, logout, updateUserLocal } = useAuth();
  const { language, setLanguage, t } = useI18n();
  const navigate = useNavigate();

  useEffect(() => {
    if (user?.preferredLanguage && user.preferredLanguage !== language) {
      setLanguage(user.preferredLanguage);
    }
    // Sync once when the signed-in user changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const toggleLanguage = async () => {
    const next = language === 'en' ? 'ne' : 'en';
    setLanguage(next);
    if (user) {
      try {
        const updated = await api.patch<User>('/users/me', {
          preferredLanguage: next,
        });
        updateUserLocal(updated);
      } catch {
        // The local language still changes even if the profile save fails.
      }
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const isStaff = role === 'STAFF' || role === 'ADMIN';
  const isAdmin = role === 'ADMIN';

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="container header-inner">
          <Link to="/" className="brand" aria-label="Mr. Incognito home">
            <span className="brand-mark" aria-hidden="true">
              M
            </span>
            <span className="brand-copy">
              <span className="brand-name">Mr. Incognito</span>
              <span className="brand-tag">{t('restaurant reservations')}</span>
            </span>
          </Link>

          <nav className="nav" aria-label="Main navigation">
            <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}>
              {t('Reserve')}
            </NavLink>
            {user && (
              <NavLink
                to="/bookings"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {isStaff ? t('Bookings') : t('My bookings')}
              </NavLink>
            )}
            {user && (
              <NavLink
                to="/waitlist"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {t('Waitlist')}
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/day"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {t('Day view')}
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/analytics"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {t('Analytics')}
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/refunds"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {t('Refunds')}
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/audit"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {t('Audit log')}
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin/tables"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Tables
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin/menu"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Menu
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin/branches"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Branches
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin/promotions"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {t('Promos & events')}
              </NavLink>
            )}
            {isAdmin && (
              <NavLink
                to="/admin/users"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Users
              </NavLink>
            )}
          </nav>

          <div className="header-account">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void toggleLanguage()}
              aria-label="Change language"
              title="Change language"
            >
              {language === 'en' ? 'नेपाली' : 'English'}
            </button>
            {user ? (
              <>
                <NavLink to="/profile" className="account-chip" title="Your profile">
                  <span className="account-avatar" aria-hidden="true">
                    {user.imageUrl ? (
                      <img src={user.imageUrl} alt="" />
                    ) : (
                      user.name.trim().charAt(0).toUpperCase()
                    )}
                  </span>
                  <span className="account-copy">
                    <span className="account-name">{user.name.split(' ')[0]}</span>
                    <span className="account-role">{ROLE_LABELS[user.role]}</span>
                  </span>
                </NavLink>
                <button
                  type="button"
                  className="icon-btn icon-btn--bordered"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <LogoutIcon size={17} />
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className="btn btn--ghost btn--sm">
                  {t('Sign in')}
                </NavLink>
                <NavLink to="/register" className="btn btn--primary btn--sm">
                  {t('Create account')}
                </NavLink>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="site-main">
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-brand">
            <span className="brand-mark brand-mark--small" aria-hidden="true">
              M
            </span>
            <span>
              <strong>Mr. Incognito</strong> · Table reservations, deposits & confirmations
            </span>
          </div>
          <div className="footer-meta">
            <span>Built by Mr. Incognito</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
