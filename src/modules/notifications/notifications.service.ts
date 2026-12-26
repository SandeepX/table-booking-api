import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  BOOKING_CONFIRMATION_JOB,
  BookingConfirmationJobData,
  NOTIFICATIONS_QUEUE,
  bookingConfirmationJobId,
} from './notifications.constants';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectQueue(NOTIFICATIONS_QUEUE)
    private readonly notificationsQueue: Queue<BookingConfirmationJobData>,
  ) {}

  /**
   * Enqueues the booking confirmation email. The stable jobId makes this
   * idempotent: enqueueing twice for the same booking yields one job.
   * Retries use exponential backoff (5 attempts).
   */
  async enqueueBookingConfirmation(bookingId: string): Promise<void> {
    const jobId = bookingConfirmationJobId(bookingId);
    await this.notificationsQueue.add(
      BOOKING_CONFIRMATION_JOB,
      { bookingId },
      {
        jobId,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 1_000 },
        removeOnFail: { age: 86_400, count: 1_000 },
      },
    );
    this.logger.log(`Enqueued booking confirmation email for ${bookingId}`);
  }
}
