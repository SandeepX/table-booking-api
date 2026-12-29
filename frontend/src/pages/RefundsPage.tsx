import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type {
  Page,
  RefundQueueItem,
  RefundStatusFilter,
} from '../api/types';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { BookingStatusBadge, RefundStatusBadge } from '../components/StatusBadge';
import {
  formatDateNpt,
  formatNpr,
  formatTimeNpt,
  PROVIDER_LABELS,
  REFUND_CUTOFF_HOURS,
  REFUND_QUEUE_FILTER_LABELS,
} from '../utils/format';

const PAGE_SIZE = 10;

const FILTERS: RefundStatusFilter[] = [
  'PENDING',
  'REFUNDED',
  'NOT_ELIGIBLE',
  'ALL',
];

export function RefundsPage() {
  const [items, setItems] = useState<Page<RefundQueueItem> | null>(null);
  const [filter, setFilter] = useState<RefundStatusFilter>('PENDING');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [target, setTarget] = useState<RefundQueueItem | null>(null);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const load = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<Page<RefundQueueItem>>('/refunds', {
        query: { status: filter, page: targetPage, limit: PAGE_SIZE },
      });
      setItems(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load(page);
  }, [load, page]);

  const openComplete = (item: RefundQueueItem) => {
    setTarget(item);
    setReference('');
    setNote('');
    setModalError(null);
  };

  const handleComplete = async (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    setBusy(true);
    setModalError(null);
    try {
      await api.post<RefundQueueItem>(
        `/refunds/${target.id}/complete`,
        {
          reference: reference.trim() || null,
          note: note.trim() || null,
        },
      );
      setNotice(
        `Refund for ${target.booking.customer.name} (${formatNpr(
          target.refundAmountPaisa ?? target.amountPaisa,
        )}) marked as processed.`,
      );
      setTarget(null);
      await load(page);
    } catch (err) {
      setModalError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const rows = items?.data ?? [];

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Staff · Cancellation policy</span>
          <h1 className="page-title">Refunds</h1>
          <p className="page-sub">
            Paid deposits cancelled at least {REFUND_CUTOFF_HOURS} hours before the
            reservation qualify for a full refund. Process gateway refunds manually,
            then record them here.
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void load(page)}
            disabled={loading}
          >
            <RefreshIcon size={16} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert variant="error" title="Could not load refunds" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <div className="toolbar card">
        <label className="field field--inline">
          <span className="field-label">Queue</span>
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as RefundStatusFilter);
              setPage(1);
            }}
          >
            {FILTERS.map((value) => (
              <option key={value} value={value}>
                {REFUND_QUEUE_FILTER_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <span className="toolbar-count">
          {items?.meta.total ?? 0} {items?.meta.total === 1 ? 'item' : 'items'}
        </span>
      </div>

      <div className="table-wrap card">
        <table className="data-table">
          <thead>
            <tr>
              <th>Reservation</th>
              <th>Guest</th>
              <th>Paid / refund</th>
              <th>Gateway</th>
              <th>Refund status</th>
              <th className="align-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading && !items && (
              <tr>
                <td colSpan={6} className="table-empty">
                  Loading refunds…
                </td>
              </tr>
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="table-empty">
                  No refunds in this queue.
                </td>
              </tr>
            )}
            {rows.map((item) => (
              <tr key={item.id}>
                <td>
                  <strong>Table {item.booking.table.name}</strong>
                  <div className="cell-sub">
                    {formatDateNpt(item.booking.startsAt)} ·{' '}
                    {formatTimeNpt(item.booking.startsAt)}
                  </div>
                  <div className="cell-sub">
                    <BookingStatusBadge status={item.booking.status} />
                  </div>
                </td>
                <td>
                  <strong>{item.booking.customer.name}</strong>
                  <div className="cell-sub">{item.booking.customer.email}</div>
                  {item.booking.cancellationReason && (
                    <div className="cell-sub" title={item.booking.cancellationReason}>
                      Reason: {item.booking.cancellationReason}
                    </div>
                  )}
                </td>
                <td>
                  <strong>{formatNpr(item.amountPaisa)}</strong>
                  <div className="cell-sub">
                    Refund:{' '}
                    {item.refundAmountPaisa !== null
                      ? formatNpr(item.refundAmountPaisa)
                      : '—'}
                  </div>
                </td>
                <td>
                  {PROVIDER_LABELS[item.provider]}
                  {item.providerTransactionId && (
                    <div className="cell-sub">
                      <code>{item.providerTransactionId.slice(0, 16)}</code>
                    </div>
                  )}
                </td>
                <td>
                  <RefundStatusBadge status={item.refundStatus} />
                  {item.refundReference && (
                    <div className="cell-sub">Ref: {item.refundReference}</div>
                  )}
                  {item.refundedBy && (
                    <div className="cell-sub">By {item.refundedBy.name}</div>
                  )}
                  {item.refundedAt && (
                    <div className="cell-sub">
                      {formatDateNpt(item.refundedAt)} {formatTimeNpt(item.refundedAt)}
                    </div>
                  )}
                </td>
                <td className="align-right">
                  {item.refundStatus === 'PENDING' && (
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => openComplete(item)}
                    >
                      Mark refunded
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {items && (
        <Pagination
          meta={items.meta}
          onPageChange={(next) => setPage(next)}
          busy={loading}
        />
      )}

      {target && (
        <Modal
          title="Record completed refund"
          subtitle={`${target.booking.customer.name} · Table ${target.booking.table.name} · ${formatNpr(
            target.refundAmountPaisa ?? target.amountPaisa,
          )}`}
          onClose={() => {
            if (!busy) setTarget(null);
          }}
          closeDisabled={busy}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setTarget(null)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="refund-form"
                className="btn btn--primary"
                disabled={busy}
              >
                {busy ? 'Saving…' : 'Mark refunded'}
              </button>
            </>
          }
        >
          <form id="refund-form" onSubmit={handleComplete} className="stack">
            <p className="modal-lead">
              Confirm you have returned the deposit through {PROVIDER_LABELS[target.provider]},
              then save the gateway reference for the audit trail.
            </p>
            {modalError && <Alert variant="error">{modalError}</Alert>}
            <label className="field">
              <span className="field-label">
                Gateway refund reference <span className="field-optional">optional</span>
              </span>
              <input
                type="text"
                value={reference}
                maxLength={200}
                onChange={(event) => setReference(event.target.value)}
                placeholder="eSewa / Khalti refund transaction id"
              />
            </label>
            <label className="field">
              <span className="field-label">
                Note <span className="field-optional">optional</span>
              </span>
              <textarea
                rows={3}
                maxLength={300}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Processed in merchant portal…"
              />
            </label>
          </form>
        </Modal>
      )}
    </section>
  );
}
