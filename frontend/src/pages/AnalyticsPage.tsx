import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import type { AnalyticsSummary, Branch } from '../api/types';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { formatNpr, NPT_OFFSET_MINUTES } from '../utils/format';

function todayNpt(): string {
  return new Date(Date.now() + NPT_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function AnalyticsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [to, setTo] = useState(todayNpt);
  const [from, setFrom] = useState(() => addDays(todayNpt(), -29));
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
      const response = await api.get<AnalyticsSummary>('/analytics/summary', {
        query: { from, to, branchId: branchId || undefined },
      });
      setData(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [from, to, branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxDailyBookings = data
    ? Math.max(1, ...data.daily.map((point) => point.bookings))
    : 1;

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Front of house · Insights</span>
          <h1 className="page-title">Analytics</h1>
          <p className="page-sub">
            Occupancy, no-show rate, revenue, reviews and waitlist for a date range.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn--ghost" onClick={() => void load()} disabled={loading}>
            <RefreshIcon size={16} /> Refresh
          </button>
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      <div className="toolbar card">
        <label className="field field--inline">
          <span className="field-label">Branch</span>
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field field--inline">
          <span className="field-label">From</span>
          <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="field field--inline">
          <span className="field-label">To</span>
          <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
        </label>
        {data && (
          <span className="toolbar-count">
            {data.from} → {data.to}
          </span>
        )}
      </div>

      {loading && !data && <div className="card table-state muted">Loading analytics…</div>}

      {data && (
        <div className="stack">
          <div className="stat-grid">
            <div className="card stat-card">
              <span className="stat-label">Total bookings</span>
              <strong className="stat-value">{data.totalBookings}</strong>
              <span className="cell-sub">
                {data.completedBookings} completed · {data.cancelledBookings} cancelled
              </span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">Occupancy</span>
              <strong className="stat-value">{percent(data.occupancyRate)}</strong>
              <span className="cell-sub">
                {data.bookedTableMinutes.toLocaleString()} / {data.openTableMinutes.toLocaleString()} table-min
              </span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">No-show rate</span>
              <strong className="stat-value">{percent(data.noShowRate)}</strong>
              <span className="cell-sub">
                {data.noShowBookings} no-shows of {data.completedBookings + data.noShowBookings} finished
              </span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">Net revenue</span>
              <strong className="stat-value">{formatNpr(data.netRevenuePaisa)}</strong>
              <span className="cell-sub">
                Paid {formatNpr(data.paidPaisa)} · refunded {formatNpr(data.refundedPaisa)}
              </span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">Reviews</span>
              <strong className="stat-value">
                {data.averageRating !== null ? `★ ${data.averageRating}` : '—'}
              </strong>
              <span className="cell-sub">{data.reviewCount} reviews in range</span>
            </div>
            <div className="card stat-card">
              <span className="stat-label">Waitlist</span>
              <strong className="stat-value">{data.waitlistJoined}</strong>
              <span className="cell-sub">
                {data.waitlistNotified} notified · {data.waitlistSeated} seated
              </span>
            </div>
          </div>

          <div className="card">
            <h2 className="section-title">Bookings per day</h2>
            {data.daily.length === 0 && <p className="muted">No data in this range.</p>}
            <div className="bar-chart">
              {data.daily.map((point) => (
                <div key={point.date} className="bar-row">
                  <span className="bar-date">{point.date.slice(5)}</span>
                  <span className="bar-track">
                    <span
                      className="bar-fill"
                      style={{ width: `${(point.bookings / maxDailyBookings) * 100}%` }}
                    />
                  </span>
                  <span className="bar-value">
                    {point.bookings} · {formatNpr(point.revenuePaisa)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="table-wrap card">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Bookings</th>
                  <th>Completed</th>
                  <th>No-shows</th>
                  <th>Cancelled</th>
                  <th>Revenue</th>
                </tr>
              </thead>
              <tbody>
                {data.daily.map((point) => (
                  <tr key={point.date}>
                    <td>{point.date}</td>
                    <td>{point.bookings}</td>
                    <td>{point.completed}</td>
                    <td>{point.noShow}</td>
                    <td>{point.cancelled}</td>
                    <td>{formatNpr(point.revenuePaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
