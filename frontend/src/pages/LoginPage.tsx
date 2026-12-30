import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { ArrowRightIcon, CalendarIcon, ShieldIcon, CardIcon } from '../components/icons';

interface LocationState {
  from?: string;
  notice?: string;
}

function safeNextPath(from: string | undefined, fallback: string): string {
  if (from && from.startsWith('/') && !from.startsWith('//')) return from;
  return fallback;
}

const DEMO_ACCOUNTS = [
  { label: 'Customer', email: 'customer@tablebooking.local', password: 'Customer@12345' },
  { label: 'Staff', email: 'staff@tablebooking.local', password: 'Staff@12345' },
  { label: 'Admin', email: 'admin@tablebooking.local', password: 'Admin@12345' },
];

export function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as LocationState | null) ?? {};
  const target = safeNextPath(state.from, '/bookings');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(state.notice ?? null);

  useEffect(() => {
    if (user) navigate(target, { replace: true });
  }, [user, navigate, target]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
      navigate(target, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="auth-page">
      <div className="container auth-grid">
        <aside className="auth-aside">
          <span className="eyebrow eyebrow--light">Welcome back</span>
          <h1>
            Your table, <em>one sign-in away.</em>
          </h1>
          <p>
            Track upcoming reservations, complete a pending deposit, or manage bookings
            and tables if you&apos;re on the restaurant team.
          </p>
          <ul className="auth-points">
            <li>
              <CalendarIcon size={17} /> View and manage your reservations
            </li>
            <li>
              <CardIcon size={17} /> Pay deposits securely with eSewa or Khalti
            </li>
            <li>
              <ShieldIcon size={17} /> Role-based access for staff and admins
            </li>
          </ul>
        </aside>

        <div className="auth-card card">
          <span className="eyebrow">Sign in</span>
          <h2 className="auth-title">Welcome back to Mr. Incognito</h2>
          <p className="muted auth-sub">Use the email and password you registered with.</p>

          {notice && (
            <Alert variant="info" onClose={() => setNotice(null)}>
              {notice}
            </Alert>
          )}
          {error && <Alert variant="error">{error}</Alert>}

          <form onSubmit={handleSubmit} className="stack">
            <label className="field">
              <span className="field-label">Email</span>
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Your password"
                required
              />
            </label>
            <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
              {!busy && <ArrowRightIcon size={17} />}
            </button>
          </form>

          {import.meta.env.DEV && (
            <div className="demo-box">
              <div className="demo-head">
                <strong>Demo accounts</strong>
                <span>Seeded for local development</span>
              </div>
              <div className="demo-list">
                {DEMO_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    className="demo-account"
                    onClick={() => {
                      setEmail(account.email);
                      setPassword(account.password);
                      setError(null);
                    }}
                  >
                    <span>{account.label}</span>
                    <small>{account.email}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="auth-switch">
            New to Mr. Incognito?{' '}
            <Link to="/register" state={{ from: state.from }}>
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
