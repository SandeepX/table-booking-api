import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import type { Booking, Branch, DayViewResponse } from '../api/types';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { Badge, BookingStatusBadge } from '../components/StatusBadge';
import {
  formatDateTimeRangeNpt,
  formatTimeNpt,
  NPT_OFFSET_MINUTES,
} from '../utils/format';

function todayNpt(): string {
  return new Date(Date.now() + NPT_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

function minuteLabel(minute: number): string {
  const hours = Math.floor(minute / 60);
  const mins = minute % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function DayViewPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [date, setDate] = useState(todayNpt);
  const [data, setData] = useState<DayViewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
      const response = await api.get<DayViewResponse>('/bookings/day', {
        query: { date, branchId: branchId || undefined },
      });
      setData(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [date, branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const markArrival = async (booking: Booking, state: 'CHECK_IN' | 'SEAT') => {
    setError(null);
    try {
      await api.patch<Booking>(`/bookings/${booking.id}/arrival`, { state });
      setNotice(
        `${state === 'CHECK_IN' ? 'Checked in' : 'Seated'} table ${booking.table.name}.`,
      );
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Front of house</span>
          <h1 className="page-title">Day view</h1>
          <p className="page-sub">
            Tables against opening hours. Check in guests and mark them seated as they arrive.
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

      <div className="toolbar card">
        <label className="field field--inline">
          <span className="field-label">Branch</span>
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            <option value="">Main branch</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field field--inline">
          <span className="field-label">Date</span>
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        {data && (
          <span className="toolbar-count">
            {data.window.isClosed
              ? `Closed · ${data.window.label}`
              : `${data.window.label} · ${data.window.openMinute !== null ? minuteLabel(data.window.openMinute) : '—'}–${
                  data.window.closeMinute !== null ? minuteLabel(data.window.closeMinute) : '—'
                } (NPT)`}
          </span>
        )}
      </div>

      {loading && !data && <div className="card table-state muted">Loading day view…</div>}

      {data && (
        <div className="stack">
          {data.tables.length === 0 && (
            <div className="card empty-state">
              <strong>No active tables</strong>
              <span className="muted">Add tables to see the day timeline.</span>
            </div>
          )}
          {data.tables.map((table) => (
            <article key={table.id} className="card timeline-table">
              <header className="timeline-head">
                <div>
                  <strong>Table {table.name}</strong>
                  <span className="cell-sub">
                    {' '}· {table.capacity} seats · {table.area ?? 'Main dining room'}
                  </span>
                </div>
                <Badge tone={table.bookings.length > 0 ? 'blue' : 'gray'}>
                  {table.bookings.length} {table.bookings.length === 1 ? 'booking' : 'bookings'}
                </Badge>
              </header>
              {table.bookings.length === 0 && (
                <p className="muted timeline-empty">No bookings for this day.</p>
              )}
              {table.bookings.map((booking) => {
                const started = new Date(booking.startsAt).getTime() <= Date.now();
                return (
                  <div key={booking.id} className="timeline-row">
                    <div className="timeline-time">
                      {formatTimeNpt(booking.startsAt)} – {formatTimeNpt(booking.endsAt)}
                    </div>
                    <div className="timeline-main">
                      <strong>
                        {booking.customer?.name ?? booking.guestName ?? 'Guest'}
                      </strong>
                      <span className="cell-sub">
                        {' '}· Party of {booking.partySize} · {formatDateTimeRangeNpt(booking.startsAt, booking.endsAt)}
                      </span>
                      <div className="timeline-flags">
                        {booking.checkedInAt && (
                          <Badge tone="green">Checked in {formatTimeNpt(booking.checkedInAt)}</Badge>
                        )}
                        {booking.seatedAt && (
                          <Badge tone="blue">Seated {formatTimeNpt(booking.seatedAt)}</Badge>
                        )}
                        {booking.joinedTables && booking.joinedTables.length > 0 && (
                          <Badge tone="amber">
                            Joined with {booking.joinedTables.map((row) => row.table.name).join(', ')}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div className="timeline-actions">
                      <BookingStatusBadge status={booking.status} />
                      {booking.status === 'CONFIRMED' && started && !booking.checkedInAt && (
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => void markArrival(booking, 'CHECK_IN')}
                        >
                          Check in
                        </button>
                      )}
                      {booking.status === 'CONFIRMED' && !booking.seatedAt && (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => void markArrival(booking, 'SEAT')}
                        >
                          Seated
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
