import type {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
  RefundStatusFilter,
  Role,
} from '../api/types';

/** Nepal has no daylight saving; Asia/Kathmandu is permanently UTC+05:45. */
export const NPT_OFFSET_MINUTES = 5 * 60 + 45;

/** Frontend estimate only; the API is the source of truth for the deposit. */
export const ESTIMATED_DEPOSIT_PER_SEAT_PAISA = Number(
  import.meta.env.VITE_DEPOSIT_PER_SEAT_PAISA ?? 50_000,
);

export function formatNpr(paisa: number): string {
  const rupees = paisa / 100;
  return `NPR ${rupees.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatNprShort(paisa: number): string {
  return formatNpr(paisa).replace(/\.00$/, '');
}

function nptParts(value: string | Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const date = typeof value === 'string' ? new Date(value) : value;
  const shifted = new Date(date.getTime() + NPT_OFFSET_MINUTES * 60_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Mon, 30 Dec 2026" in restaurant local time (NPT). */
export function formatDateNpt(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const parts = nptParts(date);
  return `${WEEKDAYS_SHORT[weekdayIndexNpt(date)]}, ${parts.day} ${MONTHS_SHORT[parts.month]} ${parts.year}`;
}

function weekdayIndexNpt(date: Date): number {
  const shifted = new Date(date.getTime() + NPT_OFFSET_MINUTES * 60_000);
  return shifted.getUTCDay();
}

/** "6:00 PM" in restaurant local time (NPT). */
export function formatTimeNpt(value: string | Date): string {
  const parts = nptParts(value);
  const period = parts.hour >= 12 ? 'PM' : 'AM';
  const hour12 = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  return `${hour12}:${String(parts.minute).padStart(2, '0')} ${period}`;
}

/** "Mon, 30 Dec · 6:00 PM – 8:00 PM" */
export function formatDateTimeRangeNpt(start: string, end: string): string {
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (formatDateNpt(startDate) === formatDateNpt(endDate)) {
    return `${formatDateNpt(startDate)} · ${formatTimeNpt(startDate)} – ${formatTimeNpt(endDate)}`;
  }
  return `${formatDateNpt(startDate)} ${formatTimeNpt(startDate)} – ${formatDateNpt(endDate)} ${formatTimeNpt(endDate)}`;
}

export function formatShortDayNpt(value: string): { day: string; month: string; weekday: string } {
  const date = new Date(value);
  const parts = nptParts(date);
  return {
    day: String(parts.day).padStart(2, '0'),
    month: MONTHS_SHORT[parts.month],
    weekday: WEEKDAYS_SHORT[weekdayIndexNpt(date)],
  };
}

/** Converts a `datetime-local` value (interpreted as NPT wall time) to ISO UTC. */
export function nptInputToIso(value: string): string {
  const normalized = value.length === 16 ? `${value}:00` : value;
  return new Date(`${normalized}+05:45`).toISOString();
}

/** Converts an ISO timestamp to a `datetime-local` value in NPT wall time. */
export function isoToNptInput(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const shifted = new Date(date.getTime() + NPT_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().slice(0, 16);
}

/** Default search: tomorrow 18:00–20:00 NPT. */
export function defaultSearchWindow(): { start: string; end: string } {
  const nptNow = new Date(Date.now() + NPT_OFFSET_MINUTES * 60_000);
  const tomorrow = new Date(
    Date.UTC(nptNow.getUTCFullYear(), nptNow.getUTCMonth(), nptNow.getUTCDate() + 1, 18, 0),
  );
  const start = new Date(tomorrow.getTime() - NPT_OFFSET_MINUTES * 60_000);
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return { start: isoToNptInput(start), end: isoToNptInput(end) };
}

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  PENDING_PAYMENT: 'Awaiting payment',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
};

export const BOOKING_STATUS_TONES: Record<BookingStatus, string> = {
  PENDING_PAYMENT: 'amber',
  CONFIRMED: 'green',
  CANCELLED: 'red',
  EXPIRED: 'gray',
  COMPLETED: 'blue',
  NO_SHOW: 'gray',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  INITIATED: 'Pending',
  COMPLETED: 'Paid',
  FAILED: 'Failed',
  EXPIRED: 'Expired',
  CANCELLED: 'Cancelled',
};

export const PAYMENT_STATUS_TONES: Record<PaymentStatus, string> = {
  INITIATED: 'amber',
  COMPLETED: 'green',
  FAILED: 'red',
  EXPIRED: 'gray',
  CANCELLED: 'gray',
};

/** Matches the backend REFUND_CUTOFF_HOURS default. */
export const REFUND_CUTOFF_HOURS = 24;

export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  NONE: 'No refund',
  PENDING: 'Refund pending',
  NOT_ELIGIBLE: 'Not eligible',
  REFUNDED: 'Refunded',
};

export const REFUND_STATUS_TONES: Record<RefundStatus, string> = {
  NONE: 'gray',
  PENDING: 'amber',
  NOT_ELIGIBLE: 'gray',
  REFUNDED: 'green',
};

export const REFUND_QUEUE_FILTER_LABELS: Record<RefundStatusFilter, string> = {
  PENDING: 'Pending refunds',
  REFUNDED: 'Refunded',
  NOT_ELIGIBLE: 'Not eligible',
  ALL: 'All',
};

export const PROVIDER_LABELS: Record<PaymentProvider, string> = {
  ESEWA: 'eSewa',
  KHALTI: 'Khalti',
};

export const ROLE_LABELS: Record<Role, string> = {
  CUSTOMER: 'Customer',
  STAFF: 'Staff',
  ADMIN: 'Admin',
};

export const ROLE_TONES: Record<Role, string> = {
  CUSTOMER: 'gray',
  STAFF: 'blue',
  ADMIN: 'accent',
};

export const FAILURE_REASON_MESSAGES: Record<string, string> = {
  missing_reference: 'The gateway response did not include a payment reference.',
  invalid_callback_data: 'The gateway returned a response we could not read.',
  unknown_payment: 'We could not match that payment to a booking.',
  payment_not_active: 'This payment attempt is no longer active.',
  verification_failed:
    'We could not verify the payment with the gateway, so the booking was not confirmed.',
  payment_not_completed: 'The payment was not completed at the gateway.',
  payment_pending:
    'The payment is still pending at the gateway. Check the booking again in a moment.',
  gateway_unavailable:
    'The payment gateway is temporarily unavailable. Please try again shortly.',
  payment_expired: 'The payment link expired before it was completed.',
  payment_cancelled: 'The payment was cancelled before it was completed.',
  booking_expired: 'The booking hold expired before the payment was confirmed.',
  booking_cancelled: 'The booking was cancelled before the payment completed.',
  already_confirmed: 'This booking was already confirmed by another payment.',
  not_payable: 'This booking can no longer be paid.',
  invalid_status: 'The payment did not complete successfully.',
};

export function describeFailureReason(reason: string | null | undefined): string {
  if (!reason) return 'The payment did not complete. You have not been charged for a confirmed booking.';
  return FAILURE_REASON_MESSAGES[reason] ?? 'The payment did not complete successfully.';
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
