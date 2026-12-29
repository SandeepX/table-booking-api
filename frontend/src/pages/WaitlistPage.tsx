import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type { Branch, WaitlistEntry, WaitlistStatus } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { Badge } from '../components/StatusBadge';
import {
  defaultSearchWindow,
  formatDateTimeRangeNpt,
  nptInputToIso,
} from '../utils/format';

const STATUS_LABELS: Record<WaitlistStatus, string> = {
  WAITING: 'Waiting',
  NOTIFIED: 'Notified',
  SEATED: 'Seated',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

const STATUS_TONES: Record<WaitlistStatus, string> = {
  WAITING: 'amber',
  NOTIFIED: 'blue',
  SEATED: 'green',
  CANCELLED: 'gray',
  EXPIRED: 'gray',
};

export function WaitlistPage() {
  const { role } = useAuth();
  const isStaff = role === 'STAFF' || role === 'ADMIN';
  const [branches, setBranches] = useState<Branch[]>([]);
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'' | WaitlistStatus>('');

  const initialWindow = defaultSearchWindow();
  const [branchId, setBranchId] = useState('');
  const [partySize, setPartySize] = useState('4');
  const [startsAt, setStartsAt] = useState(initialWindow.start);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [joining, setJoining] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Branch[]>('/branches')
      .then((response) => {
        setBranches(response);
        if (response.length > 0) setBranchId((current) => current || response[0].id);
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<WaitlistEntry[]>('/waitlist', {
        query: { status: statusFilter || undefined },
      });
      setEntries(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleJoin = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const guests = Number(partySize);
    if (!Number.isInteger(guests) || guests < 1 || guests > 50) {
      setFormError('Party size must be a whole number between 1 and 50.');
      return;
    }
    setJoining(true);
    try {
      const payload: Record<string, unknown> = {
        branchId: branchId || undefined,
        partySize: guests,
        startsAt: nptInputToIso(startsAt),
      };
      if (isStaff && guestName.trim()) {
        payload.guestName = guestName.trim();
        if (guestPhone.trim()) payload.guestPhone = guestPhone.trim();
        if (guestEmail.trim()) payload.guestEmail = guestEmail.trim();
      }
      await api.post<WaitlistEntry>('/waitlist', payload);
      setNotice('Added to the waitlist. We will email you when a matching table opens.');
      setGuestName('');
      setGuestPhone('');
      setGuestEmail('');
      await load();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  const cancelEntry = async (entry: WaitlistEntry) => {
    setError(null);
    try {
      await api.post<WaitlistEntry>(`/waitlist/${entry.id}/cancel`);
      setNotice('Waitlist entry cancelled.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const setEntryStatus = async (
    entry: WaitlistEntry,
    status: 'NOTIFIED' | 'SEATED' | 'CANCELLED',
  ) => {
    setError(null);
    try {
      await api.patch<WaitlistEntry>(`/waitlist/${entry.id}/status`, { status });
      setNotice(`Waitlist entry marked as ${STATUS_LABELS[status].toLowerCase()}.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">{isStaff ? 'Front of house' : 'No table right now?'}</span>
          <h1 className="page-title">Waitlist</h1>
          <p className="page-sub">
            Join the waitlist for a time window. When a matching table is cancelled, we email you
            so you can book it.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn--ghost" onClick={() => void load()} disabled={loading}>
            <RefreshIcon size={16} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && <Alert variant="error">{error}</Alert>}

      <div className="split-layout">
        <form className="card form-card stack" onSubmit={handleJoin}>
          <h2 className="section-title">Join the waitlist</h2>
          {formError && <Alert variant="error">{formError}</Alert>}
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Branch</span>
              <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Party size</span>
              <input
                type="number"
                min={1}
                max={50}
                value={partySize}
                onChange={(event) => setPartySize(event.target.value)}
                required
              />
            </label>
          </div>
          <label className="field">
            <span className="field-label">Preferred time (Nepal time)</span>
            <input
              type="datetime-local"
              value={startsAt}
              onChange={(event) => setStartsAt(event.target.value)}
              required
            />
          </label>
          {isStaff && (
            <>
              <label className="field">
                <span className="field-label">
                  Guest name <span className="field-optional">optional, for phone guests</span>
                </span>
                <input
                  type="text"
                  value={guestName}
                  onChange={(event) => setGuestName(event.target.value)}
                  placeholder="Leave blank to use the account holder"
                />
              </label>
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Guest phone</span>
                  <input
                    type="tel"
                    value={guestPhone}
                    onChange={(event) => setGuestPhone(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Guest email</span>
                  <input
                    type="email"
                    value={guestEmail}
                    onChange={(event) => setGuestEmail(event.target.value)}
                  />
                </label>
              </div>
            </>
          )}
          <button type="submit" className="btn btn--primary" disabled={joining}>
            {joining ? 'Joining…' : 'Join waitlist'}
          </button>
        </form>

        <div className="stack">
          <div className="toolbar card">
            <label className="field field--inline">
              <span className="field-label">Status</span>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as '' | WaitlistStatus)}
              >
                <option value="">All</option>
                {(['WAITING', 'NOTIFIED', 'SEATED', 'CANCELLED', 'EXPIRED'] as WaitlistStatus[]).map(
                  (status) => (
                    <option key={status} value={status}>
                      {STATUS_LABELS[status]}
                    </option>
                  ),
                )}
              </select>
            </label>
            <span className="toolbar-count">
              {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>

          {loading && entries.length === 0 && (
            <div className="card table-state muted">Loading waitlist…</div>
          )}
          {!loading && entries.length === 0 && (
            <div className="card empty-state">
              <strong>No waitlist entries</strong>
              <span className="muted">Join the waitlist to get notified when a slot opens.</span>
            </div>
          )}
          {entries.map((entry) => {
            const name = entry.customer?.name ?? entry.guestName ?? 'Guest';
            const canCancel = entry.status === 'WAITING' || entry.status === 'NOTIFIED';
            return (
              <article key={entry.id} className="card waitlist-card">
                <div className="waitlist-head">
                  <div>
                    <strong>{name}</strong>
                    <span className="cell-sub">
                      {' '}· Party of {entry.partySize}
                      {entry.branch ? ` · ${entry.branch.name}` : ''}
                    </span>
                    <div className="cell-sub">
                      {formatDateTimeRangeNpt(entry.startsAt, entry.endsAt)}
                    </div>
                  </div>
                  <Badge tone={STATUS_TONES[entry.status]}>{STATUS_LABELS[entry.status]}</Badge>
                </div>
                <div className="row-actions">
                  {!isStaff && canCancel && (
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      onClick={() => void cancelEntry(entry)}
                    >
                      Cancel
                    </button>
                  )}
                  {isStaff && entry.status === 'WAITING' && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => void setEntryStatus(entry, 'NOTIFIED')}
                    >
                      Mark notified
                    </button>
                  )}
                  {isStaff && entry.status !== 'SEATED' && entry.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => void setEntryStatus(entry, 'SEATED')}
                    >
                      Seated
                    </button>
                  )}
                  {isStaff && entry.status !== 'CANCELLED' && entry.status !== 'SEATED' && (
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      onClick={() => void setEntryStatus(entry, 'CANCELLED')}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
