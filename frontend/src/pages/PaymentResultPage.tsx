import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type { Payment } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { HoldCountdown } from '../components/HoldCountdown';
import { ArrowRightIcon, CheckIcon, CloseIcon, ClockIcon } from '../components/icons';
import {
  BookingStatusBadge,
  PaymentStatusBadge,
} from '../components/StatusBadge';
import {
  PROVIDER_LABELS,
  describeFailureReason,
  formatDateTimeRangeNpt,
  formatNpr,
} from '../utils/format';

type Outcome = 'success' | 'failed' | 'pending' | 'unknown';

const MAX_POLL_ATTEMPTS = 8;
const POLL_INTERVAL_MS = 2500;

export function PaymentResultPage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const statusParam = searchParams.get('status');
  const reasonParam = searchParams.get('reason');
  const paymentId = searchParams.get('paymentId');
  const bookingId = searchParams.get('bookingId');

  const [payment, setPayment] = useState<Payment | null>(null);
  const [loading, setLoading] = useState(Boolean(paymentId && user));
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [pollKey, setPollKey] = useState(0);
  const [checking, setChecking] = useState(false);

  const checkOnce = useCallback(async (): Promise<Payment | null> => {
    if (!paymentId || !user) return null;
    try {
      const result = await api.get<Payment>(`/payments/${paymentId}`);
      setPayment(result);
      setFetchError(null);
      return result;
    } catch (error) {
      setFetchError(errorMessage(error));
      return null;
    }
  }, [paymentId, user]);

  useEffect(() => {
    if (!paymentId || !user) {
      setLoading(false);
      return;
    }
    let active = true;
    let timer: number | undefined;
    let attempts = 0;

    const tick = async () => {
      const result = await checkOnce();
      if (!active) return;
      setLoading(false);
      if (result && result.status === 'INITIATED' && attempts < MAX_POLL_ATTEMPTS) {
        attempts += 1;
        timer = window.setTimeout(() => void tick(), POLL_INTERVAL_MS);
      }
    };

    void tick();
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [paymentId, user, checkOnce, pollKey]);

  const handleCheckAgain = async () => {
    setChecking(true);
    await checkOnce();
    setPollKey((key) => key + 1);
    setChecking(false);
  };

  let outcome: Outcome;
  if (payment) {
    if (payment.status === 'COMPLETED') outcome = 'success';
    else if (payment.status === 'INITIATED') outcome = 'pending';
    else outcome = 'failed';
  } else if (loading) {
    outcome = 'pending';
  } else if (statusParam === 'success') {
    outcome = 'success';
  } else if (statusParam === 'failed') {
    outcome = 'failed';
  } else {
    outcome = 'unknown';
  }

  const failureText =
    reasonParam && reasonParam !== 'payment_pending'
      ? describeFailureReason(reasonParam)
      : payment?.failureReason
        ? payment.failureReason
        : describeFailureReason(reasonParam);

  const titleByOutcome: Record<Outcome, string> = {
    success: 'Your table is confirmed',
    failed: 'Payment not completed',
    pending: 'Payment pending',
    unknown: 'Payment status',
  };

  const copyByOutcome: Record<Outcome, string> = {
    success:
      'We verified your deposit with the gateway and confirmed your booking. A confirmation email is on its way to your inbox.',
    failed:
      reasonParam && reasonParam !== 'payment_pending'
        ? failureText
        : 'The payment did not go through, so the booking was not confirmed.',
    pending:
      'We are waiting for the gateway to confirm your payment. This page checks automatically — your booking is confirmed as soon as the gateway reports success.',
    unknown:
      'We could not find payment details for this page. Check your bookings to see the latest status of your reservation.',
  };

  const icon =
    outcome === 'success' ? (
      <span className="result-icon result-icon--success" aria-hidden="true">
        <CheckIcon size={30} />
      </span>
    ) : outcome === 'pending' ? (
      <span className="result-icon result-icon--pending" aria-hidden="true">
        <ClockIcon size={28} />
      </span>
    ) : (
      <span className="result-icon result-icon--failed" aria-hidden="true">
        <CloseIcon size={28} />
      </span>
    );

  return (
    <section className="result-page">
      <div className="container result-container">
        <div className="result-card card">
          {icon}
          <span className="eyebrow">Payment result</span>
          <h1 className="result-title">{loading && !payment ? 'Checking your payment…' : titleByOutcome[outcome]}</h1>
          <p className="result-copy">
            {loading && !payment ? 'One moment while we verify the latest status.' : copyByOutcome[outcome]}
          </p>

          {fetchError && (
            <Alert variant="warning">
              Could not load payment details: {fetchError}
            </Alert>
          )}

          {!user && paymentId && !fetchError && (
            <Alert variant="info">
              Sign in as the booking owner to see live payment details. Your booking
              status is still shown here.
            </Alert>
          )}

          {payment && (
            <>
              {payment.status === 'INITIATED' && payment.booking.paymentDueAt && (
                <div className="result-hold">
                  <HoldCountdown dueAt={payment.booking.paymentDueAt} />
                  <span className="muted">
                    until your table hold expires
                  </span>
                </div>
              )}

              <dl className="result-details">
                <div>
                  <dt>Amount</dt>
                  <dd>{formatNpr(payment.amountPaisa)}</dd>
                </div>
                <div>
                  <dt>Method</dt>
                  <dd>{PROVIDER_LABELS[payment.provider]}</dd>
                </div>
                <div>
                  <dt>Table</dt>
                  <dd>{payment.booking.table.name}</dd>
                </div>
                <div>
                  <dt>Reservation</dt>
                  <dd>
                    {formatDateTimeRangeNpt(
                      payment.booking.startsAt,
                      payment.booking.endsAt,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Payment status</dt>
                  <dd>
                    <PaymentStatusBadge status={payment.status} />
                  </dd>
                </div>
                <div>
                  <dt>Booking status</dt>
                  <dd>
                    <BookingStatusBadge status={payment.booking.status} />
                  </dd>
                </div>
                {payment.providerTransactionId && (
                  <div>
                    <dt>Gateway transaction</dt>
                    <dd>
                      <code>{payment.providerTransactionId}</code>
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Payment reference</dt>
                  <dd>
                    <code>{payment.id}</code>
                  </dd>
                </div>
              </dl>
            </>
          )}

          {!payment && (bookingId || paymentId) && (
            <dl className="result-details">
              {bookingId && (
                <div>
                  <dt>Booking reference</dt>
                  <dd>
                    <code>{bookingId}</code>
                  </dd>
                </div>
              )}
              {paymentId && (
                <div>
                  <dt>Payment reference</dt>
                  <dd>
                    <code>{paymentId}</code>
                  </dd>
                </div>
              )}
            </dl>
          )}

          {outcome === 'pending' && paymentId && user && (
            <div className="result-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleCheckAgain()}
                disabled={checking}
              >
                {checking ? 'Checking…' : 'Check status again'}
              </button>
              <Link to="/bookings" className="btn btn--ghost">
                View my bookings
              </Link>
            </div>
          )}

          {outcome !== 'pending' && (
            <div className="result-actions">
              {user ? (
                <Link to="/bookings" className="btn btn--primary">
                  {outcome === 'failed' ? 'Go to my bookings' : 'View my bookings'}
                  <ArrowRightIcon size={16} />
                </Link>
              ) : (
                <Link
                  to="/login"
                  state={{
                    from: `${location.pathname}${location.search}`,
                    notice: 'Sign in to see your bookings and payment details.',
                  }}
                  className="btn btn--primary"
                >
                  Sign in to view bookings
                </Link>
              )}
              <Link to="/" className="btn btn--ghost">
                Back to reservations
              </Link>
            </div>
          )}

          {outcome === 'pending' && !user && (
            <div className="result-actions">
              <Link
                to="/login"
                state={{ from: `${location.pathname}${location.search}` }}
                className="btn btn--primary"
              >
                Sign in to track payment
              </Link>
              <Link to="/" className="btn btn--ghost">
                Back to reservations
              </Link>
            </div>
          )}

          {outcome === 'failed' && (
            <p className="result-hint">
              If money left your account but this page says failed, sign in and open the
              booking — your payment status is reconciled with the gateway when you check
              it. You can also{' '}
              <button
                type="button"
                className="link-button"
                onClick={() => navigate('/bookings')}
              >
                view your bookings
              </button>
              .
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
