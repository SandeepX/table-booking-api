export const NOTIFICATIONS_QUEUE = 'notifications';

export const BOOKING_CONFIRMATION_JOB = 'booking-confirmation';
export const BOOKING_REMINDER_JOB = 'booking-reminder';
export const BOOKING_CANCELLATION_JOB = 'booking-cancellation';
export const BOOKING_RESCHEDULE_JOB = 'booking-reschedule';
export const EMAIL_VERIFICATION_JOB = 'email-verification';
export const PASSWORD_RESET_JOB = 'password-reset';
export const WAITLIST_OPENING_JOB = 'waitlist-opening';

export interface BookingNotificationJobData {
  bookingId: string;
}

export interface AuthEmailJobData {
  to: string;
  name: string;
  token: string;
  language?: string;
}

export interface WaitlistOpeningJobData {
  to: string;
  name: string;
  startsAt: string;
  partySize: number;
  phone?: string | null;
  language?: string;
}

export type NotificationJobData =
  | BookingNotificationJobData
  | AuthEmailJobData
  | WaitlistOpeningJobData;

/**
 * Stable job ids allow duplicate enqueues to be deduplicated.
 * BullMQ v6 forbids ":" in custom job ids, so "_" is used as separator.
 */
export function bookingConfirmationJobId(bookingId: string): string {
  return `${BOOKING_CONFIRMATION_JOB}_${bookingId}`;
}

export function bookingReminderJobId(bookingId: string): string {
  return `${BOOKING_REMINDER_JOB}_${bookingId}`;
}
