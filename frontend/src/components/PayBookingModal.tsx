import { useState } from 'react';
import { api, errorMessage, submitPaymentRedirect } from '../api/client';
import type {
  BookingStatus,
  InitiatePaymentResponse,
  PaymentProvider,
} from '../api/types';
import {
  PROVIDER_LABELS,
  formatDateTimeRangeNpt,
  formatNpr,
} from '../utils/format';
import { Alert } from './Alert';
import { HoldCountdown, useHoldActive } from './HoldCountdown';
import { CardIcon, ShieldIcon } from './icons';
import { Modal } from './Modal';

export interface PayableBooking {
  id: string;
  table: { id: string; name: string };
  startsAt: string;
  endsAt: string;
  partySize: number;
  status: BookingStatus;
  depositAmountPaisa: number;
  paymentDueAt: string | null;
}

interface PayBookingModalProps {
  booking: PayableBooking;
  onClose: () => void;
  onPaymentStateChanged?: () => void;
}

const PROVIDERS: Array<{
  id: PaymentProvider;
  blurb: string;
  className: string;
}> = [
  {
    id: 'ESEWA',
    blurb: 'ePay v2 · wallet & mobile banking',
    className: 'provider-logo--esewa',
  },
  {
    id: 'KHALTI',
    blurb: 'Khalti wallet & bank checkout',
    className: 'provider-logo--khalti',
  },
];

export function PayBookingModal({
  booking,
  onClose,
  onPaymentStateChanged,
}: PayBookingModalProps) {
  const [provider, setProvider] = useState<PaymentProvider>('ESEWA');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const holdActive = useHoldActive(booking.paymentDueAt);

  const handlePay = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const response = await api.post<InitiatePaymentResponse>(
        `/bookings/${booking.id}/payments`,
        { provider },
      );
      // Browser navigates away to the gateway checkout.
      submitPaymentRedirect(response.nextAction);
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
      onPaymentStateChanged?.();
    }
  };

  return (
    <Modal
      title="Complete your reservation"
      subtitle="Pay the deposit to confirm your table."
      onClose={onClose}
      closeDisabled={submitting}
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            disabled={submitting}
          >
            Pay later
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={handlePay}
            disabled={submitting || !holdActive}
          >
            {submitting
              ? 'Connecting to gateway…'
              : holdActive
                ? `Continue to ${PROVIDER_LABELS[provider]}`
                : 'Hold expired'}
          </button>
        </>
      }
    >
      <div className="pay-summary">
        <div className="pay-summary-row">
          <div>
            <span className="eyebrow">Table</span>
            <strong className="pay-table">{booking.table.name}</strong>
          </div>
          <div className="pay-amount">
            <span className="eyebrow">Deposit due</span>
            <strong>{formatNpr(booking.depositAmountPaisa)}</strong>
          </div>
        </div>
        <div className="pay-meta">
          <span>{formatDateTimeRangeNpt(booking.startsAt, booking.endsAt)}</span>
          <span>·</span>
          <span>
            {booking.partySize} {booking.partySize === 1 ? 'guest' : 'guests'}
          </span>
        </div>
        {booking.paymentDueAt && (
          <div className="pay-hold">
            <HoldCountdown dueAt={booking.paymentDueAt} />
            <span className="muted">
              until {new Date(booking.paymentDueAt).toLocaleTimeString('en-US', {
                hour: 'numeric',
                minute: '2-digit',
                timeZone: 'Asia/Kathmandu',
              })}{' '}
              NPT
            </span>
          </div>
        )}
      </div>

      {!holdActive && (
        <Alert variant="warning">
          Your payment hold has expired and the table has been released. Close this
          dialog and make a new reservation.
        </Alert>
      )}

      {error && <Alert variant="error">{error}</Alert>}

      <fieldset className="provider-fieldset" disabled={submitting || !holdActive}>
        <legend className="field-label">Choose a payment method</legend>
        <div className="provider-grid" role="radiogroup" aria-label="Payment method">
          {PROVIDERS.map((item) => {
            const selected = provider === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`provider-option${selected ? ' provider-option--selected' : ''}`}
                onClick={() => setProvider(item.id)}
              >
                <span className={`provider-logo ${item.className}`}>
                  {PROVIDER_LABELS[item.id]}
                </span>
                <span className="provider-copy">
                  <strong>{PROVIDER_LABELS[item.id]}</strong>
                  <small>{item.blurb}</small>
                </span>
                <span className="provider-radio" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="pay-notes">
        <p>
          <ShieldIcon size={16} />
          <span>
            Payment is verified on our server. Your booking is confirmed only after the
            gateway reports a completed payment of the exact deposit.
          </span>
        </p>
        <p>
          <CardIcon size={16} />
          <span>
            You will leave this site for the gateway&apos;s checkout page and return here
            afterwards. {provider === 'ESEWA' ? 'eSewa' : 'Khalti'} sandbox credentials
            are required to complete the payment.
          </span>
        </p>
      </div>
    </Modal>
  );
}
