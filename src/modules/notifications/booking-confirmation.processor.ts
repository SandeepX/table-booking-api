import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { BookingStatus } from '../../generated/prisma/client';
import { BookingsRepository } from '../bookings/bookings.repository';
import { MailService } from './mail.service';
import {
  BOOKING_CONFIRMATION_JOB,
  BookingConfirmationJobData,
  NOTIFICATIONS_QUEUE,
} from './notifications.constants';

@Processor(NOTIFICATIONS_QUEUE)
export class BookingConfirmationProcessor extends WorkerHost {
  private readonly logger = new Logger(BookingConfirmationProcessor.name);

  constructor(
    private readonly bookings: BookingsRepository,
    private readonly mail: MailService,
  ) {
    super();
  }

  async process(job: Job<BookingConfirmationJobData>): Promise<void> {
    if (job.name !== BOOKING_CONFIRMATION_JOB) {
      this.logger.warn(`Ignoring unknown job "${job.name}" (${job.id})`);
      return;
    }

    const { bookingId } = job.data;
    // Load fresh state on every attempt so retries do not send stale details.
    const booking = await this.bookings.findByIdWithRelations(bookingId);
    if (!booking) {
      this.logger.warn(`Booking ${bookingId} no longer exists; skipping email`);
      return;
    }
    if (booking.status !== BookingStatus.CONFIRMED) {
      this.logger.warn(
        `Booking ${bookingId} is ${booking.status}, not CONFIRMED; skipping email`,
      );
      return;
    }

    await this.mail.sendBookingConfirmation(booking);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<BookingConfirmationJobData> | undefined, error: Error): void {
    this.logger.error(
      `Notification job ${job?.id ?? 'unknown'} failed on attempt ${job?.attemptsMade ?? 0}: ${error.message}`,
    );
  }
}
