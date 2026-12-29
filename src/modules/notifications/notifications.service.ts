import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  BOOKING_CANCELLATION_JOB,
  BOOKING_CONFIRMATION_JOB,
  BOOKING_REMINDER_JOB,
  BOOKING_RESCHEDULE_JOB,
  EMAIL_VERIFICATION_JOB,
  NOTIFICATIONS_QUEUE,
  NotificationJobData,
  PASSWORD_RESET_JOB,
  WAITLIST_OPENING_JOB,
  WaitlistOpeningJobData,
  bookingConfirmationJobId,
  bookingReminderJobId,
} from './notifications.constants';

const JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 2_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  removeOnFail: { age: 86_400, count: 1_000 },
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly reminderHoursBefore: number;

  constructor(
    @InjectQueue(NOTIFICATIONS_QUEUE)
    private readonly notificationsQueue: Queue<NotificationJobData>,
    config: ConfigService,
  ) {
    this.reminderHoursBefore = config.get<number>('REMINDER_HOURS_BEFORE', 2);
  }

  /**
   * Enqueues the booking confirmation email with a stable jobId so duplicate
   * enqueues for the same booking yield one email.
   */
  async enqueueBookingConfirmation(bookingId: string): Promise<void> {
    await this.notificationsQueue.add(
      BOOKING_CONFIRMATION_JOB,
      { bookingId },
      { ...JOB_OPTIONS, jobId: bookingConfirmationJobId(bookingId) },
    );
    this.logger.log(`Enqueued booking confirmation email for ${bookingId}`);
  }

  /**
   * Schedules a "your table is in 2 hours" reminder via a delayed BullMQ job.
   * Any previous reminder for the booking is removed first (e.g. reschedule).
   */
  async enqueueBookingReminder(bookingId: string, startsAt: Date): Promise<void> {
    const delay =
      startsAt.getTime() -
      Date.now() -
      this.reminderHoursBefore * 60 * 60 * 1000;
    if (delay <= 0) return;

    await this.cancelBookingReminder(bookingId);
    const jobId = bookingReminderJobId(bookingId);
    await this.notificationsQueue.add(
      BOOKING_REMINDER_JOB,
      { bookingId },
      { ...JOB_OPTIONS, jobId, delay },
    );
    this.logger.log(
      `Scheduled booking reminder for ${bookingId} in ${Math.round(delay / 60_000)} min`,
    );
  }

  async cancelBookingReminder(bookingId: string): Promise<void> {
    const jobId = bookingReminderJobId(bookingId);
    const existing = await this.notificationsQueue.getJob(jobId);
    if (existing) {
      await existing.remove().catch(() => undefined);
    }
  }

  async enqueueBookingCancellation(bookingId: string): Promise<void> {
    await this.cancelBookingReminder(bookingId);
    await this.notificationsQueue.add(
      BOOKING_CANCELLATION_JOB,
      { bookingId },
      JOB_OPTIONS,
    );
    this.logger.log(`Enqueued booking cancellation email for ${bookingId}`);
  }

  async enqueueBookingReschedule(bookingId: string): Promise<void> {
    await this.notificationsQueue.add(
      BOOKING_RESCHEDULE_JOB,
      { bookingId },
      JOB_OPTIONS,
    );
    this.logger.log(`Enqueued booking reschedule email for ${bookingId}`);
  }

  async enqueueEmailVerification(
    to: string,
    name: string,
    token: string,
    language?: string,
  ): Promise<void> {
    await this.notificationsQueue.add(
      EMAIL_VERIFICATION_JOB,
      { to, name, token, language },
      JOB_OPTIONS,
    );
  }

  async enqueuePasswordReset(
    to: string,
    name: string,
    token: string,
    language?: string,
  ): Promise<void> {
    await this.notificationsQueue.add(
      PASSWORD_RESET_JOB,
      { to, name, token, language },
      JOB_OPTIONS,
    );
  }

  /** Tells a waitlisted guest that a table opened up for their slot. */
  async enqueueWaitlistOpening(
    payload: WaitlistOpeningJobData,
  ): Promise<void> {
    await this.notificationsQueue.add(WAITLIST_OPENING_JOB, payload, JOB_OPTIONS);
  }
}
