import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { Alert } from '../components/Alert';
import { LogoutIcon, ShieldIcon } from '../components/icons';
import { Badge, RoleBadge } from '../components/StatusBadge';
import { formatDateNpt, initials } from '../utils/format';

export function ProfilePage() {
  const { user, logout, updateUserLocal } = useAuth();
  const { language, setLanguage, t } = useI18n();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [preferredLanguage, setPreferredLanguage] = useState<'en' | 'ne'>(
    user?.preferredLanguage ?? language,
  );
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageNotice, setImageNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  if (!user) return null;

  const handleImageSelect = (event: ChangeEvent<HTMLInputElement>) => {
    setImageError(null);
    setImageNotice(null);
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setImageFile(null);
      return;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setImageError('Choose a JPEG, PNG or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setImageError('Image must be 2 MB or smaller.');
      event.target.value = '';
      return;
    }
    setImageFile(file);
  };

  const handleImageUpload = async () => {
    if (!imageFile) return;
    setImageBusy(true);
    setImageError(null);
    setImageNotice(null);
    try {
      const form = new FormData();
      form.append('image', imageFile);
      const updated = user.imageUrl
        ? await api.putForm<User>('/users/me/image', form)
        : await api.postForm<User>('/users/me/image', form);
      updateUserLocal(updated);
      setImageFile(null);
      setImageNotice('Profile photo updated.');
    } catch (err) {
      setImageError(errorMessage(err));
    } finally {
      setImageBusy(false);
    }
  };

  const handleImageRemove = async () => {
    setImageBusy(true);
    setImageError(null);
    setImageNotice(null);
    try {
      await api.delete('/users/me/image');
      const updated = await api.get<User>('/users/me');
      updateUserLocal(updated);
      setImageFile(null);
      setImageNotice('Profile photo removed.');
    } catch (err) {
      setImageError(errorMessage(err));
    } finally {
      setImageBusy(false);
    }
  };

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
        preferredLanguage,
      });
      updateUserLocal(updated);
      setLanguage(preferredLanguage);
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
          <span className="eyebrow">{t('Profile')}</span>
          <h1 className="page-title">{t('Profile & security')}</h1>
          <p className="page-sub">
            {t('Keep your contact details up to date and rotate your password regularly.')}
          </p>
        </div>
      </div>

      <div className="profile-grid">
        <aside className="card profile-card">
          <span className="avatar avatar--lg" aria-hidden="true">
            {(imagePreview ?? user.imageUrl) ? (
              <img src={imagePreview ?? user.imageUrl ?? undefined} alt="" />
            ) : (
              initials(user.name) || '?'
            )}
          </span>
          <h2 className="profile-name">{user.name}</h2>
          <p className="profile-email">{user.email}</p>
          <div className="profile-badges">
            <RoleBadge role={user.role} />
            <Badge tone={user.isActive ? 'green' : 'gray'}>
              {user.isActive ? 'Active' : 'Deactivated'}
            </Badge>
            {user.repeatNoShow && (
              <Badge tone="amber">{t('Repeat no-show')}</Badge>
            )}
          </div>
          {imageError && <Alert variant="error">{imageError}</Alert>}
          {imageNotice && (
            <Alert variant="success" onClose={() => setImageNotice(null)}>
              {imageNotice}
            </Alert>
          )}
          <div className="image-upload-actions" style={{ width: '100%' }}>
            <label className="btn btn--ghost btn--sm" htmlFor="profile-image-input">
              {imageFile ? 'Choose another photo' : user.imageUrl ? 'Change photo' : 'Add photo'}
            </label>
            <input
              id="profile-image-input"
              type="file"
              hidden
              accept="image/jpeg,image/png,image/webp"
              onChange={handleImageSelect}
              disabled={imageBusy}
            />
            {imageFile && (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => void handleImageUpload()}
                disabled={imageBusy}
              >
                {imageBusy ? 'Uploading…' : 'Upload photo'}
              </button>
            )}
            {user.imageUrl && !imageFile && (
              <button
                type="button"
                className="btn btn--danger-ghost btn--sm"
                onClick={() => void handleImageRemove()}
                disabled={imageBusy}
              >
                {imageBusy ? 'Removing…' : 'Remove photo'}
              </button>
            )}
            <span className="image-upload-hint">JPEG, PNG or WebP up to 2 MB.</span>
          </div>
          <dl className="profile-meta">
            <div>
              <dt>{t('Phone')}</dt>
              <dd>{user.phone ?? t('Not added')}</dd>
            </div>
            <div>
              <dt>{t('No-shows')}</dt>
              <dd>{user.noShowCount ?? 0}</dd>
            </div>
            <div>
              <dt>{t('Member since')}</dt>
              <dd>{formatDateNpt(user.createdAt)}</dd>
            </div>
          </dl>
          <button type="button" className="btn btn--ghost btn--full" onClick={() => void handleSignOut()}>
            <LogoutIcon size={16} /> {t('Sign out')}
          </button>
        </aside>

        <div className="profile-forms">
          <div className="card form-card">
            <div className="card-head">
              <div>
                <span className="eyebrow">{t('Details')}</span>
                <h2>{t('Personal information')}</h2>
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
                  <span className="field-label">{t('Full name')}</span>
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
                    {t('Phone')} <span className="field-optional">{t('optional')}</span>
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
                <span className="field-label">{t('Preferred language')}</span>
                <select
                  value={preferredLanguage}
                  onChange={(event) =>
                    setPreferredLanguage(event.target.value as 'en' | 'ne')
                  }
                >
                  <option value="en">English</option>
                  <option value="ne">नेपाली</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">{t('Email')}</span>
                <input type="email" value={user.email} disabled readOnly />
                <span className="field-hint">
                  Email is used for sign-in and booking confirmations and can&apos;t be
                  changed here.
                </span>
              </label>
              <div className="form-actions">
                <button type="submit" className="btn btn--primary" disabled={profileBusy}>
                  {profileBusy ? t('Saving…') : t('Save profile')}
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
