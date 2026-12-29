import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { Booking, BookingStatus, Page, Table } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { HoldCountdown } from '../components/HoldCountdown';
import {
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  RefreshIcon,
  UsersIcon,
} from '../components/icons';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { PayBookingModal } from '../components/PayBookingModal';
import { BookingStatusBadge, RefundStatusBadge } from '../components/StatusBadge';
import {
  BOOKING_STATUS_LABELS,
  formatDateTimeRangeNpt,
  formatNpr,
  formatNprShort,
  formatShortDayNpt,
  REFUND_CUTOFF_HOURS,
} from '../utils/format';

const STATUS_FILTERS: BookingStatus[] = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
  'NO_SHOW',
];

const PAGE_SIZE = 8;

type StaffTerminalStatus = 'COMPLETED' | 'NO_SHOW';

export function BookingsPage() {
  const { user, role } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isStaff = role === 'STAFF' || role === 'ADMIN';

  const [bookings, setBookings] = useState<Page<Booking> | null>(null);
  const [tables, setTables] = useState<Table[]>([]);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<'' | BookingStatus>('');
  const [tableFilter, setTableFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const [payingBooking, setPayingBooking] = useState<Booking | null>(null);

  const [cancellingBooking, setCancellingBooking] = useState<Booking | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [statusAction, setStatusAction] = useState<{
    booking: Booking;
    status: StaffTerminalStatus;
  } | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Clear the one-time navigation notice from history.
  useEffect(() => {
    if ((location.state as { notice?: string } | null)?.notice) {
      navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadBookings = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const response = await api.get<Page<Booking>>('/bookings', {
          query: {
            page: targetPage,
            limit: PAGE_SIZE,
            status: statusFilter || undefined,
            tableId: isStaff ? tableFilter || undefined : undefined,
          },
        });
        setBookings(response);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [isStaff, statusFilter, tableFilter],
  );

  useEffect(() => {
    void loadBookings(page);
  }, [loadBookings, page]);

  useEffect(() => {
    if (!isStaff) return;
    let cancelled = false;
    api
      .get<Page<Table>>('/tables', { query: { limit: 100 } })
      .then((response) => {
        if (!cancelled) setTables(response.data);
      })
      .catch(() => {
        // The table filter is a convenience; ignore load failures here.
      });
    return () => {
      cancelled = true;
    };
  }, [isStaff]);

  const resetFilters = () => {
    setStatusFilter('');
    setTableFilter('');
    setPage(1);
  };

  const openCancelModal = (booking: Booking) => {
    setCancellingBooking(booking);
    setCancelReason('');
    setCancelError(null);
  };

  const handleCancel = async () => {
    if (!cancellingBooking) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      const trimmed = cancelReason.trim();
      const response = await api.post<Booking>(
        `/bookings/${cancellingBooking.id}/cancel`,
        trimmed ? { reason: trimmed } : {},
      );
      const pendingRefund = response.payments.some(
        (payment) => payment.refundStatus === 'PENDING',
      );
      setNotice(
        `Booking for table ${cancellingBooking.table.name} was cancelled.${
          pendingRefund
            ? ' A full deposit refund is queued for staff processing.'
            : ''
        }`,
      );
      setCancellingBooking(null);
      setActionError(null);
      await loadBookings(page);
    } catch (err) {
      setCancelError(errorMessage(err));
    } finally {
      setCancelBusy(false);
    }
  };

  const handleStatusUpdate = async () => {
    if (!statusAction) return;
    setStatusBusy(true);
    setStatusError(null);
    try {
      await api.patch<Booking>(`/bookings/${statusAction.booking.id}/status`, {
        status: statusAction.status,
      });
      setNotice(
        `Booking for table ${statusAction.booking.table.name} marked as ${
          statusAction.status === 'COMPLETED' ? 'completed' : 'no-show'
        }.`,
      );
      setStatusAction(null);
      setActionError(null);
      await loadBookings(page);
    } catch (err) {
      setStatusError(errorMessage(err));
    } finally {
      setStatusBusy(false);
    }
  };

  const handlePayModalClose = async () => {
    setPayingBooking(null);
    await loadBookings(page);
  };

  const canCustomerCancel = (booking: Booking): boolean => {
    if (booking.status !== 'PENDING_PAYMENT' && booking.status !== 'CONFIRMED') {
      return false;
    }
    return new Date(booking.startsAt).getTime() > Date.now();
  };

  const refundEligible = (booking: Booking): boolean =>
    booking.status === 'CONFIRMED' &&
    booking.payments.some((payment) => payment.status === 'COMPLETED') &&
    new Date(booking.startsAt).getTime() - Date.now() >=
      REFUND_CUTOFF_HOURS * 60 * 60 * 1000;

  const total = bookings?.meta.total ?? 0;

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">{isStaff ? 'Front of house' : 'Your reservations'}</span>
          <h1 className="page-title">{isStaff ? 'Bookings' : 'My bookings'}</h1>
          <p className="page-sub">
            {isStaff
              ? 'Monitor holds, confirmations and completed visits. Update bookings as guests arrive.'
              : 'Complete pending deposits, check upcoming reservations, or cancel plans.'}
          </p>
        </div>
        <div className="page-head-actions">
          {!isStaff && (
            <Link to="/" className="btn btn--primary">
              <CalendarIcon size={17} /> New reservation
            </Link>
          )}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void loadBookings(page)}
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
      {actionError && (
        <Alert variant="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {error && (
        <Alert variant="error" title="Could not load bookings">
          {error}
        </Alert>
      )}

      {isStaff && (
        <div className="toolbar card">
          <label className="field field--inline">
            <span className="field-label">Status</span>
            <select
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as '' | BookingStatus);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>
                  {BOOKING_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </label>
          <label className="field field--inline">
            <span className="field-label">Table</span>
            <select
              value={tableFilter}
              onChange={(event) => {
                setTableFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All tables</option>
              {tables.map((table) => (
                <option key={table.id} value={table.id}>
                  {table.name}
                  {table.area ? ` · ${table.area}` : ''}
                </option>
              ))}
            </select>
          </label>
          {(statusFilter || tableFilter) && (
            <button
              type="button"
              className="btn btn--ghost btn--sm toolbar-reset"
              onClick={resetFilters}
            >
              Clear filters
            </button>
          )}
          <span className="toolbar-count">
            {total} {total === 1 ? 'booking' : 'bookings'}
          </span>
        </div>
      )}

      {loading && !bookings && (
        <div className="bookings-list" aria-hidden="true">
          {[0, 1].map((item) => (
            <div key={item} className="booking-card card booking-card--skeleton" />
          ))}
        </div>
      )}

      {bookings && bookings.data.length === 0 && !loading && (
        <div className="card empty-state">
          <span className="empty-emblem" aria-hidden="true">
            <CalendarIcon size={22} />
          </span>
          <h3>
            {isStaff
              ? statusFilter || tableFilter
                ? 'No bookings match these filters'
                : 'No bookings yet'
              : 'No reservations yet'}
          </h3>
          <p className="muted">
            {isStaff
              ? 'Try clearing the filters or check back once guests start booking.'
              : 'Find a free table for your next meal and it will show up here.'}
          </p>
          {isStaff ? (
            (statusFilter || tableFilter) && (
              <button type="button" className="btn btn--primary" onClick={resetFilters}>
                Clear filters
              </button>
            )
          ) : (
            <Link to="/" className="btn btn--primary">
              Find a table
            </Link>
          )}
        </div>
      )}

      {bookings && bookings.data.length > 0 && (
        <div className={`bookings-list${loading ? ' is-refreshing' : ''}`}>
          {bookings.data.map((booking) => {
            const date = formatShortDayNpt(booking.startsAt);
            const refundPayment = booking.payments.find(
              (payment) => payment.refundStatus !== 'NONE',
            );
            const started = new Date(booking.startsAt).getTime() <= Date.now();
            const showCancel =
              isStaff
                ? booking.status === 'PENDING_PAYMENT' || booking.status === 'CONFIRMED'
                : canCustomerCancel(booking);
            return (
              <article key={booking.id} className="booking-card card">
                <div className="booking-date" aria-hidden="true">
                  <span className="booking-weekday">{date.weekday}</span>
                  <span className="booking-day">{date.day}</span>
                  <span className="booking-month">{date.month}</span>
                </div>

                <div className="booking-main">
                  <div className="booking-head">
                    <div>
                      <h3 className="booking-title">
                        Table {booking.table.name}
                        <span className="booking-area">
                          {booking.table.area ?? 'Main dining room'}
                        </span>
                      </h3>
                      <p className="booking-when">
                        <ClockIcon size={15} />
                        {formatDateTimeRangeNpt(booking.startsAt, booking.endsAt)}
                        <span className="sep">·</span>
                        <UsersIcon size={15} />
                        Party of {booking.partySize}
                      </p>
                    </div>
                    <BookingStatusBadge status={booking.status} />
                  </div>

                  {isStaff && (
                    <p className="booking-guest">
                      {booking.customer.name} · {booking.customer.email}
                    </p>
                  )}

                  <div className="booking-facts">
                    <span>
                      Deposit <strong>{formatNpr(booking.depositAmountPaisa)}</strong>
                    </span>
                    <span>
                      Ref <code>{booking.id.slice(0, 8)}</code>
                    </span>
                  </div>

                  {booking.status === 'PENDING_PAYMENT' && booking.paymentDueAt && (
                    <div className="booking-hold-row">
                      <HoldCountdown dueAt={booking.paymentDueAt} />
                      <span className="muted">Complete the deposit to confirm your table.</span>
                    </div>
                  )}

                  {booking.notes && (
                    <p className="booking-notes">
                      <span className="booking-notes-label">Notes</span> {booking.notes}
                    </p>
                  )}
                  {booking.cancellationReason && (
                    <p className="booking-notes booking-notes--cancel">
                      <span className="booking-notes-label">Cancellation</span>{' '}
                      {booking.cancellationReason}
                    </p>
                  )}
                  {refundPayment && (
                    <p className="booking-notes booking-notes--refund">
                      <RefundStatusBadge status={refundPayment.refundStatus} />
                      {refundPayment.refundAmountPaisa !== null &&
                        refundPayment.refundAmountPaisa > 0 && (
                          <span className="refund-amount">
                            {formatNprShort(refundPayment.refundAmountPaisa)}
                          </span>
                        )}
                      {refundPayment.refundReference && (
                        <span className="cell-sub">
                          Ref: {refundPayment.refundReference}
                        </span>
                      )}
                    </p>
                  )}
                  {booking.status === 'COMPLETED' && booking.completedAt && (
                    <p className="booking-notes booking-notes--done">
                      <CheckIcon size={14} /> Visit completed
                    </p>
                  )}
                </div>

                <div className="booking-actions">
                  {booking.status === 'PENDING_PAYMENT' && (
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => setPayingBooking(booking)}
                    >
                      Pay deposit
                    </button>
                  )}
                  {isStaff && booking.status === 'CONFIRMED' && started && (
                    <>
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => {
                          setStatusError(null);
                          setStatusAction({ booking, status: 'COMPLETED' });
                        }}
                      >
                        Mark completed
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => {
                          setStatusError(null);
                          setStatusAction({ booking, status: 'NO_SHOW' });
                        }}
                      >
                        No-show
                      </button>
                    </>
                  )}
                  {isStaff && booking.status === 'CONFIRMED' && !started && (
                    <span className="booking-confirm-note">
                      Status actions unlock once the reservation starts.
                    </span>
                  )}
                  {showCancel && (
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      onClick={() => openCancelModal(booking)}
                    >
                      Cancel booking
                    </button>
                  )}
                  {user && !isStaff && booking.status === 'CONFIRMED' && (
                    <span className="booking-confirm-note">
                      Show your confirmation email at the door.
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {bookings && (
        <Pagination
          meta={bookings.meta}
          onPageChange={(next) => setPage(next)}
          busy={loading}
        />
      )}

      {payingBooking && (
        <PayBookingModal
          booking={payingBooking}
          onClose={() => void handlePayModalClose()}
          onPaymentStateChanged={() => void loadBookings(page)}
        />
      )}

      {cancellingBooking && (
        <Modal
          title={`Cancel booking for table ${cancellingBooking.table.name}?`}
          subtitle={formatDateTimeRangeNpt(
            cancellingBooking.startsAt,
            cancellingBooking.endsAt,
          )}
          onClose={() => {
            if (!cancelBusy) setCancellingBooking(null);
          }}
          closeDisabled={cancelBusy}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setCancellingBooking(null)}
                disabled={cancelBusy}
              >
                Keep booking
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => void handleCancel()}
                disabled={cancelBusy}
              >
                {cancelBusy ? 'Cancelling…' : 'Cancel booking'}
              </button>
            </>
          }
        >
          <p className="modal-lead">
            The table will be released for other guests
            {cancellingBooking.status === 'PENDING_PAYMENT'
              ? ' and any pending gateway checkout is invalidated.'
              : '.'}
            {refundEligible(cancellingBooking)
              ? ` Your paid deposit of ${formatNpr(
                  cancellingBooking.depositAmountPaisa,
                )} qualifies for a full refund under the ${REFUND_CUTOFF_HOURS}-hour cancellation policy; staff will process it manually after cancellation.`
              : cancellingBooking.status === 'CONFIRMED' &&
                ` Cancellations within ${REFUND_CUTOFF_HOURS} hours of the reservation are not eligible for a deposit refund.`}
          </p>
          {cancelError && <Alert variant="error">{cancelError}</Alert>}
          <label className="field">
            <span className="field-label">
              Reason <span className="field-optional">optional</span>
            </span>
            <textarea
              rows={3}
              maxLength={300}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              placeholder="Change of plans…"
            />
          </label>
        </Modal>
      )}

      {statusAction && (
        <Modal
          title={
            statusAction.status === 'COMPLETED'
              ? `Mark table ${statusAction.booking.table.name} as completed?`
              : `Mark table ${statusAction.booking.table.name} as a no-show?`
          }
          subtitle={`${statusAction.booking.customer.name} · ${formatDateTimeRangeNpt(
            statusAction.booking.startsAt,
            statusAction.booking.endsAt,
          )}`}
          onClose={() => {
            if (!statusBusy) setStatusAction(null);
          }}
          closeDisabled={statusBusy}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setStatusAction(null)}
                disabled={statusBusy}
              >
                Back
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleStatusUpdate()}
                disabled={statusBusy}
              >
                {statusBusy
                  ? 'Saving…'
                  : statusAction.status === 'COMPLETED'
                    ? 'Mark completed'
                    : 'Mark no-show'}
              </button>
            </>
          }
        >
          <p className="modal-lead">
            {statusAction.status === 'COMPLETED'
              ? 'Use this once the guests have finished their visit. This closes the booking.'
              : 'Use this when the guests never arrived. This closes the booking and frees the record.'}
          </p>
          {statusError && <Alert variant="error">{statusError}</Alert>}
        </Modal>
      )}
    </section>
  );
}
