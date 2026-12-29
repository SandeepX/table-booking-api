import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import type { AuditLog, Page } from '../api/types';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { Badge } from '../components/StatusBadge';
import { formatDateNpt, formatTimeNpt } from '../utils/format';

const ACTION_LABELS: Record<string, string> = {
  BOOKING_CANCELLED: 'Booking cancelled',
  BOOKING_RESCHEDULED: 'Booking rescheduled',
  REFUND_COMPLETED: 'Refund completed',
  BOOKING_NO_SHOW: 'No-show',
};

const ACTION_TONES: Record<string, string> = {
  BOOKING_CANCELLED: 'red',
  BOOKING_RESCHEDULED: 'amber',
  REFUND_COMPLETED: 'green',
  BOOKING_NO_SHOW: 'gray',
};

export function AuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<Page<AuditLog>>('/audit-logs', {
        query: {
          action: action || undefined,
          from: from || undefined,
          to: to || undefined,
          limit: 50,
        },
      });
      setLogs(response.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [action, from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Staff · History</span>
          <h1 className="page-title">Audit log</h1>
          <p className="page-sub">
            Who cancelled, rescheduled or refunded what, and when. Staff see their own branch.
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
          <span className="field-label">Action</span>
          <select value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="">All actions</option>
            {Object.entries(ACTION_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field field--inline">
          <span className="field-label">From</span>
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="field field--inline">
          <span className="field-label">To</span>
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
      </div>

      <div className="table-wrap card">
        <table className="data-table">
          <thead>
            <tr>
              <th>When (NPT)</th>
              <th>Action</th>
              <th>Who</th>
              <th>What</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((log) => (
              <tr key={log.id}>
                <td>
                  <span className="cell-strong">{formatDateNpt(log.createdAt)}</span>
                  <span className="cell-sub">{formatTimeNpt(log.createdAt)}</span>
                </td>
                <td>
                  <Badge tone={ACTION_TONES[log.action] ?? 'gray'}>
                    {ACTION_LABELS[log.action] ?? log.action}
                  </Badge>
                </td>
                <td>
                  {log.actor ? (
                    <>
                      <span className="cell-strong">{log.actor.name}</span>
                      <span className="cell-sub">{log.actor.email}</span>
                    </>
                  ) : (
                    <span className="muted">System</span>
                  )}
                </td>
                <td>
                  <span className="cell-strong">
                    {log.entityType === 'PAYMENT' ? 'Payment' : 'Booking'}{' '}
                    <code>{log.entityId.slice(0, 8)}</code>
                  </span>
                  {log.booking && (
                    <span className="cell-sub">
                      Table {log.booking.table.name} · {log.booking.partySize} guests
                    </span>
                  )}
                </td>
                <td>
                  <code className="audit-meta">
                    {log.metadata ? JSON.stringify(log.metadata) : '—'}
                  </code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && logs.length === 0 && <div className="table-state muted">Loading audit log…</div>}
        {!loading && logs.length === 0 && (
          <div className="table-state">
            <strong>No audit entries</strong>
            <span className="muted">Cancellations, reschedules, refunds and no-shows will appear here.</span>
          </div>
        )}
      </div>
    </section>
  );
}
