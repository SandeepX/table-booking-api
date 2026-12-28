import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import type { Role } from '../api/types';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}`, notice: 'Sign in to continue.' }}
      />
    );
  }
  return <>{children}</>;
}

export function RequireRole({
  roles,
  children,
}: {
  roles: Role[];
  children: ReactNode;
}) {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated || !user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}`, notice: 'Sign in to continue.' }}
      />
    );
  }
  if (!roles.includes(user.role)) {
    return (
      <section className="container page">
        <div className="card empty-state">
          <span className="eyebrow">Restricted</span>
          <h1 className="page-title">This area is for staff only</h1>
          <p className="muted">
            Your account doesn&apos;t have permission to manage this section.
          </p>
          <Link to="/" className="btn btn--primary">
            Back to reservations
          </Link>
        </div>
      </section>
    );
  }
  return <>{children}</>;
}
