import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { BOOKING_INCLUDE } from '../../common/prisma/booking-include';
import { BookingStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { MailService } from './mail.service';
import { SmsService } from './sms.service';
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
} from './notifications.constants';

@Processor(NOTIFICATIONS_QUEUE)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly sms: SmsService,
  ) {
    super();
  }

  async process(job: Job<NotificationJobData>): Promise<void> {
    const data = job.data;
    if (job.name === WAITLIST_OPENING_JOB) {
      const { to, name, startsAt, partySize, phone, language } = data as {
        to: string;
        name: string;
        startsAt: string;
        partySize: number;
        phone?: string | null;
        language?: string;
      };
      await this.mail.sendWaitlistOpening(
        to,
        name,
        new Date(startsAt),
        partySize,
        language,
      );
      if (phone) {
        try {
          await this.sms.sendWaitlistOpening(
            phone,
            name,
            new Date(startsAt),
            partySize,
            language,
          );
        } catch (error) {
          this.logger.error(
            `Failed to send waitlist SMS to ${phone}: ${
              error instanceof Error ? error.message : 'unknown error'
            }`,
          );
        }
      }
      return;
    }
    if (job.name === EMAIL_VERIFICATION_JOB || job.name === PASSWORD_RESET_JOB) {
      const { to, name, token, language } = data as {
        to: string;
        name: string;
        token: string;
        language?: string;
      };
      if (job.name === EMAIL_VERIFICATION_JOB) {
        await this.mail.sendEmailVerification(to, name, token, language);
      } else {
        await this.mail.sendPasswordReset(to, name, token, language);
      }
      return;
    }

    const bookingJobs = [
      BOOKING_CONFIRMATION_JOB,
      BOOKING_REMINDER_JOB,
      BOOKING_CANCELLATION_JOB,
      BOOKING_RESCHEDULE_JOB,
    ];
    if (!bookingJobs.includes(job.name)) {
      this.logger.warn(`Ignoring unknown job "${job.name}" (${job.id})`);
      return;
    }

    const { bookingId } = data as { bookingId: string };
    // Load fresh state on every attempt so retries do not send stale details.
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: BOOKING_INCLUDE,
    });
    if (!booking) {
      this.logger.warn(`Booking ${bookingId} no longer exists; skipping email`);
      return;
    }

    const expectedStatus =
      job.name === BOOKING_CANCELLATION_JOB
        ? BookingStatus.CANCELLED
        : BookingStatus.CONFIRMED;
    if (booking.status !== expectedStatus) {
      this.logger.warn(
        `Booking ${bookingId} is ${booking.status}, not ${expectedStatus}; skipping ${job.name}`,
      );
      return;
    }
    if (
      job.name === BOOKING_REMINDER_JOB &&
      booking.startsAt.getTime() <= Date.now()
    ) {
      this.logger.warn(
        `Booking ${bookingId} already started; skipping reminder`,
      );
      return;
    }

    const kind =
      job.name === BOOKING_CONFIRMATION_JOB
        ? 'confirmation'
        : job.name === BOOKING_REMINDER_JOB
          ? 'reminder'
          : job.name === BOOKING_CANCELLATION_JOB
            ? 'cancellation'
            : 'reschedule';
    await this.mail.sendBookingEmail(booking, kind);
    try {
      await this.sms.sendBookingSms(booking, kind);
    } catch (error) {
      this.logger.error(
        `Failed to send ${kind} SMS for booking ${bookingId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<NotificationJobData> | undefined, error: Error): void {
    this.logger.error(
      `Notification job ${job?.id ?? 'unknown'} (${job?.name ?? 'unknown'}) failed on attempt ${job?.attemptsMade ?? 0}: ${error.message}`,
    );
  }
}
