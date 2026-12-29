import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import request from 'supertest';
import { BookingStatus } from '../src/generated/prisma/client';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { MailService } from '../src/modules/notifications/mail.service';
import {
  BOOKING_CONFIRMATION_JOB,
  NOTIFICATIONS_QUEUE,
  bookingConfirmationJobId,
} from '../src/modules/notifications/notifications.constants';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { createTestApp, resetDatabase } from './helpers/test-app';

async function waitFor<T>(
  check: () => T | undefined | Promise<T | undefined>,
  timeoutMs = 10_000,
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Notifications (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let mailService: MailService;
  let notifications: NotificationsService;
  let queue: Queue;

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    mailService = app.get(MailService);
    notifications = app.get(NotificationsService);
    queue = app.get<Queue>(getQueueToken(NOTIFICATIONS_QUEUE));
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetDatabase(app);
    mailService.sentMessages.length = 0;
  });

  async function createBooking(
    overrides: {
      email?: string;
      name?: string;
      status?: BookingStatus;
      notes?: string | null;
      tableName?: string;
    } = {},
  ) {
    const email = overrides.email ?? 'asha@example.com';
    const name = overrides.name ?? 'Asha Gurung';
    const response = await api()
      .post('/api/v1/auth/register')
      .send({ email, password: 'StrongPass123!', name })
      .expect(201);
    const userId = response.body.user.id as string;
    const table = await prisma.table.create({
      data: {
        name: overrides.tableName ?? 'T5',
        capacity: 6,
        area: 'Patio',
        isActive: true,
      },
    });
    return prisma.booking.create({
      data: {
        customerId: userId,
        tableId: table.id,
        startsAt: new Date('2027-03-05T12:30:00.000Z'), // 18:15 NPT
        endsAt: new Date('2027-03-05T14:30:00.000Z'),
        partySize: 4,
        status: overrides.status ?? BookingStatus.CONFIRMED,
        depositAmountPaisa: 200_000,
        paymentDueAt: null,
        notes: overrides.notes ?? 'Anniversary <3',
      },
    });
  }

  async function waitForJobCompleted(bookingId: string): Promise<Job> {
    const jobId = bookingConfirmationJobId(bookingId);
    return waitFor(async () => {
      const job = await queue.getJob(jobId);
      if (!job) return undefined;
      const state = await job.getState();
      return state === 'completed' ? job : undefined;
    });
  }

  it('delivers the booking confirmation email and deduplicates enqueues by booking id', async () => {
    const booking = await createBooking();

    await notifications.enqueueBookingConfirmation(booking.id);
    await notifications.enqueueBookingConfirmation(booking.id);

    const mail = await waitFor(() =>
      mailService.sentMessages.find((m) => m.text.includes(booking.id)),
    );

    expect(mail.to).toBe('asha@example.com');
    expect(mail.subject).toContain('Your table booking is confirmed: T5');
    expect(mail.subject).toContain('05 Mar 2027');
    expect(mail.text).toContain('Hi Asha Gurung,');
    expect(mail.text).toContain('Table: T5 (Patio)');
    expect(mail.text).toContain('Party size: 4');
    expect(mail.text).toContain('Deposit: NPR 2,000.00');
    expect(mail.text).toContain('18:15');
    expect(mail.text).toContain('Notes: Anniversary <3');
    expect(mail.html).toContain('Anniversary &lt;3');
    expect(mail.html).not.toContain('Anniversary <3');

    const job = await waitForJobCompleted(booking.id);
    expect(job.name).toBe(BOOKING_CONFIRMATION_JOB);
    expect(job.data).toEqual({ bookingId: booking.id });
    expect(job.opts.attempts).toBe(5);
    expect(job.opts.backoff).toEqual({
      type: 'exponential',
      delay: 2_000,
    });

    // Dedupe: delayed second enqueue for the same booking sends nothing new.
    await notifications.enqueueBookingConfirmation(booking.id);
    await sleep(400);
    expect(
      mailService.sentMessages.filter((m) => m.text.includes(booking.id)),
    ).toHaveLength(1);
  });

  it('skips cancelled bookings and unknown booking ids', async () => {
    const cancelled = await createBooking({ status: BookingStatus.CANCELLED });
    await notifications.enqueueBookingConfirmation(cancelled.id);
    await waitForJobCompleted(cancelled.id);

    const missingId = '00000000-0000-4000-8000-000000000099';
    await notifications.enqueueBookingConfirmation(missingId);
    await waitForJobCompleted(missingId);

    await sleep(300);
    expect(mailService.sentMessages.filter((m) => !m.subject.includes('Verify'))).toHaveLength(0);
  });

  it('retries a failed email job with backoff and eventually delivers', async () => {
    const booking = await createBooking({
      email: 'retry@example.com',
      name: 'Retry Guest',
      notes: null,
    });
    const original = mailService.sendBookingEmail.bind(mailService);
    const spy = jest
      .spyOn(mailService, 'sendBookingEmail')
      .mockRejectedValueOnce(new Error('temporary SMTP failure'))
      .mockImplementation((b, kind) => original(b, kind));

    try {
      await notifications.enqueueBookingConfirmation(booking.id);
      const mail = await waitFor(
        () =>
          mailService.sentMessages.find((m) => m.text.includes(booking.id)),
        12_000,
      );
      expect(mail.to).toBe('retry@example.com');
      expect(spy).toHaveBeenCalledTimes(2);
      const job = await waitForJobCompleted(booking.id);
      expect(job.attemptsMade).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('only sends booking confirmations for CONFIRMED bookings', async () => {
    const pending = await createBooking({
      email: 'pending@example.com',
      status: BookingStatus.PENDING_PAYMENT,
    });
    await notifications.enqueueBookingConfirmation(pending.id);
    await waitForJobCompleted(pending.id);

    const completed = await createBooking({
      email: 'done@example.com',
      name: 'Done Guest',
      status: BookingStatus.COMPLETED,
      tableName: 'T6',
    });
    await notifications.enqueueBookingConfirmation(completed.id);
    await waitForJobCompleted(completed.id);

    await sleep(300);
    expect(mailService.sentMessages.filter((m) => !m.subject.includes('Verify'))).toHaveLength(0);
  });
});
