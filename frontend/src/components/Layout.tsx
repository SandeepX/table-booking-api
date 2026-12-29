import { NavLink, Outlet, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../utils/format';
import { LogoutIcon } from './icons';

export function Layout() {
  const { user, role, logout } = useAuth();
  const navigate = useNavigate();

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
          <Link to="/" className="brand" aria-label="Aangan home">
            <span className="brand-mark" aria-hidden="true">
              A
            </span>
            <span className="brand-copy">
              <span className="brand-name">Aangan</span>
              <span className="brand-tag">restaurant reservations</span>
            </span>
          </Link>

          <nav className="nav" aria-label="Main navigation">
            <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}>
              Reserve
            </NavLink>
            {user && (
              <NavLink
                to="/bookings"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                {isStaff ? 'Bookings' : 'My bookings'}
              </NavLink>
            )}
            {user && (
              <NavLink
                to="/waitlist"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Waitlist
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/day"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Day view
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/analytics"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Analytics
              </NavLink>
            )}
            {isStaff && (
              <NavLink
                to="/refunds"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Refunds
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
                to="/admin/users"
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
              >
                Users
              </NavLink>
            )}
          </nav>

          <div className="header-account">
            {user ? (
              <>
                <NavLink to="/profile" className="account-chip" title="Your profile">
                  <span className="account-avatar" aria-hidden="true">
                    {user.name.trim().charAt(0).toUpperCase()}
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
                  Sign in
                </NavLink>
                <NavLink to="/register" className="btn btn--primary btn--sm">
                  Create account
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
              A
            </span>
            <span>
              <strong>Aangan</strong> · Table reservations, deposits & confirmations
            </span>
          </div>
          <div className="footer-meta">
            <span>NestJS · PostgreSQL · Redis</span>
            <span>Payments via eSewa &amp; Khalti</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
