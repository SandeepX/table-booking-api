import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { ArrowRightIcon, CalendarIcon, CardIcon, ShieldIcon } from '../components/icons';

interface LocationState {
  from?: string;
}

function safeNextPath(from: string | undefined): string {
  if (from && from.startsWith('/') && !from.startsWith('//')) return from;
  return '/';
}

export function RegisterPage() {
  const { register, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as LocationState | null) ?? {};
  const target = safeNextPath(state.from);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) navigate(target, { replace: true });
  }, [user, navigate, target]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (name.trim().length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (phone.trim() && !/^\+?[0-9]{7,15}$/.test(phone.trim())) {
      setError('Phone must be 7–15 digits, with an optional leading +.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      await register({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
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
          <span className="eyebrow eyebrow--light">Join Mr. Incognito</span>
          <h1>
            Reserve now, <em>relax later.</em>
          </h1>
          <p>
            Create a free account to book tables, hold them while you pay the deposit,
            and keep every reservation in one place.
          </p>
          <ul className="auth-points">
            <li>
              <CalendarIcon size={17} /> Book any open table in seconds
            </li>
            <li>
              <CardIcon size={17} /> Deposit via eSewa or Khalti
            </li>
            <li>
              <ShieldIcon size={17} /> Confirmation email after verified payment
            </li>
          </ul>
        </aside>

        <div className="auth-card card">
          <span className="eyebrow">Create account</span>
          <h2 className="auth-title">Start booking tables</h2>
          <p className="muted auth-sub">
            It takes less than a minute. All fields except phone are required.
          </p>

          {error && <Alert variant="error">{error}</Alert>}

          <form onSubmit={handleSubmit} className="stack">
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Full name</span>
                <input
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Asha Gurung"
                  minLength={2}
                  maxLength={100}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">
                  Phone <span className="field-optional">optional</span>
                </span>
                <input
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="+9779800000000"
                />
              </label>
            </div>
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
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="At least 8 characters"
                  minLength={8}
                  maxLength={128}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Confirm password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Repeat password"
                  minLength={8}
                  maxLength={128}
                  required
                />
              </label>
            </div>
            <button type="submit" className="btn btn--primary btn--full" disabled={busy}>
              {busy ? 'Creating account…' : 'Create account'}
              {!busy && <ArrowRightIcon size={17} />}
            </button>
          </form>

          <p className="auth-switch">
            Already have an account?{' '}
            <Link to="/login" state={{ from: state.from }}>
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
