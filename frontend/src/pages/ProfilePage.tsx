import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { LogoutIcon, ShieldIcon } from '../components/icons';
import { Badge, RoleBadge } from '../components/StatusBadge';
import { formatDateNpt, initials } from '../utils/format';

export function ProfilePage() {
  const { user, logout, updateUserLocal } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  if (!user) return null;

  const handleProfileSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    if (name.trim().length < 2) {
      setProfileError('Name must be at least 2 characters long.');
      return;
    }
    const trimmedPhone = phone.trim();
    if (trimmedPhone && !/^\+?[0-9]{7,15}$/.test(trimmedPhone)) {
      setProfileError('Phone must be 7–15 digits, with an optional leading +.');
      return;
    }
    setProfileBusy(true);
    try {
      const updated = await api.patch<User>('/users/me', {
        name: name.trim(),
        phone: trimmedPhone ? trimmedPhone : null,
      });
      updateUserLocal(updated);
      setName(updated.name);
      setPhone(updated.phone ?? '');
      setProfileNotice('Profile updated.');
    } catch (err) {
      setProfileError(errorMessage(err));
    } finally {
      setProfileBusy(false);
    }
  };

  const handlePasswordSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      await api.patch<void>('/users/me/password', {
        currentPassword: currentPassword || undefined,
        newPassword,
      });
      await logout();
      navigate('/login', {
        replace: true,
        state: {
          notice: 'Password updated. Please sign in again with your new password.',
        },
      });
    } catch (err) {
      setPasswordError(errorMessage(err));
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/');
  };

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Account</span>
          <h1 className="page-title">Profile &amp; security</h1>
          <p className="page-sub">
            Keep your contact details up to date and rotate your password regularly.
          </p>
        </div>
      </div>

      <div className="profile-grid">
        <aside className="card profile-card">
          <span className="avatar avatar--lg" aria-hidden="true">
            {initials(user.name) || '?'}
          </span>
          <h2 className="profile-name">{user.name}</h2>
          <p className="profile-email">{user.email}</p>
          <div className="profile-badges">
            <RoleBadge role={user.role} />
            <Badge tone={user.isActive ? 'green' : 'gray'}>
              {user.isActive ? 'Active' : 'Deactivated'}
            </Badge>
          </div>
          <dl className="profile-meta">
            <div>
              <dt>Phone</dt>
              <dd>{user.phone ?? 'Not added'}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{formatDateNpt(user.createdAt)}</dd>
            </div>
          </dl>
          <button type="button" className="btn btn--ghost btn--full" onClick={() => void handleSignOut()}>
            <LogoutIcon size={16} /> Sign out
          </button>
        </aside>

        <div className="profile-forms">
          <div className="card form-card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Details</span>
                <h2>Personal information</h2>
              </div>
            </div>
            {profileNotice && (
              <Alert variant="success" onClose={() => setProfileNotice(null)}>
                {profileNotice}
              </Alert>
            )}
            {profileError && <Alert variant="error">{profileError}</Alert>}
            <form onSubmit={handleProfileSubmit} className="stack">
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Full name</span>
                  <input
                    type="text"
                    value={name}
                    minLength={2}
                    maxLength={100}
                    onChange={(event) => setName(event.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">
                    Phone <span className="field-optional">optional</span>
                  </span>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="+9779800000000"
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">Email</span>
                <input type="email" value={user.email} disabled readOnly />
                <span className="field-hint">
                  Email is used for sign-in and booking confirmations and can&apos;t be
                  changed here.
                </span>
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn--primary" disabled={profileBusy}>
                  {profileBusy ? 'Saving…' : 'Save profile'}
                </button>
              </div>
            </form>
          </div>

          <div className="card form-card">
            <div className="card-head">
              <div>
                <span className="eyebrow">Security</span>
                <h2>Change password</h2>
              </div>
              <span className="card-head-icon" aria-hidden="true">
                <ShieldIcon size={18} />
              </span>
            </div>
            <p className="muted card-sub">
              Changing your password signs you out of every device, including this one.
            </p>
            {passwordError && <Alert variant="error">{passwordError}</Alert>}
            <form onSubmit={handlePasswordSubmit} className="stack">
              <label className="field">
                <span className="field-label">Current password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  placeholder="Required if you already have a password"
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">New password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    minLength={8}
                    maxLength={128}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder="At least 8 characters"
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Confirm new password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    minLength={8}
                    maxLength={128}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Repeat new password"
                    required
                  />
                </label>
              </div>
              <div className="form-actions">
                <button type="submit" className="btn btn--primary" disabled={passwordBusy}>
                  {passwordBusy ? 'Updating…' : 'Update password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
