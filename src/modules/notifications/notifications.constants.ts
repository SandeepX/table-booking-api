export const NOTIFICATIONS_QUEUE = 'notifications';
export const BOOKING_CONFIRMATION_JOB = 'booking-confirmation';

export interface BookingConfirmationJobData {
  bookingId: string;
}

/**
 * Stable job id so duplicate enqueues for the same booking are deduplicated.
 * BullMQ v6 forbids ":" in custom job ids, so "_" is used as separator.
 */
export function bookingConfirmationJobId(bookingId: string): string {
  return `${BOOKING_CONFIRMATION_JOB}_${bookingId}`;
}
