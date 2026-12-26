import { Job } from 'bullmq';
import { BookingStatus } from '../../generated/prisma/client';
import {
  BookingWithRelations,
  BookingsRepository,
} from '../bookings/bookings.repository';
import { BookingConfirmationProcessor } from './booking-confirmation.processor';
import { MailService } from './mail.service';
import {
  BOOKING_CONFIRMATION_JOB,
  BookingConfirmationJobData,
} from './notifications.constants';

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';

function makeBooking(
  overrides: Partial<BookingWithRelations> = {},
): BookingWithRelations {
  const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return {
    id: BOOKING_ID,
    customerId: '22222222-2222-4222-8222-222222222222',
    tableId: '33333333-3333-4333-8333-333333333333',
    startsAt,
    endsAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000),
    partySize: 2,
    status: BookingStatus.CONFIRMED,
    depositAmountPaisa: 100_000,
    paymentDueAt: null,
    notes: null,
    cancelledAt: null,
    cancelledById: null,
    cancellationReason: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    table: {
      id: '33333333-3333-4333-8333-333333333333',
      name: 'T1',
      capacity: 4,
      area: null,
    },
    customer: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Test Customer',
      email: 'customer@example.com',
    },
    ...overrides,
  };
}

function makeJob(
  data: BookingConfirmationJobData,
  name = BOOKING_CONFIRMATION_JOB,
): Job<BookingConfirmationJobData> {
  return {
    id: 'job-1',
    name,
    data,
    attemptsMade: 0,
  } as unknown as Job<BookingConfirmationJobData>;
}

describe('BookingConfirmationProcessor', () => {
  let bookings: jest.Mocked<BookingsRepository>;
  let mail: jest.Mocked<MailService>;
  let processor: BookingConfirmationProcessor;

  beforeEach(() => {
    bookings = {
      findByIdWithRelations: jest.fn(),
    } as unknown as jest.Mocked<BookingsRepository>;
    mail = {
      sendBookingConfirmation: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<MailService>;
    processor = new BookingConfirmationProcessor(bookings, mail);
  });

  it('sends the confirmation email for a CONFIRMED booking', async () => {
    const booking = makeBooking();
    bookings.findByIdWithRelations.mockResolvedValue(booking);

    await processor.process(makeJob({ bookingId: BOOKING_ID }));

    expect(bookings.findByIdWithRelations).toHaveBeenCalledWith(BOOKING_ID);
    expect(mail.sendBookingConfirmation).toHaveBeenCalledWith(booking);
  });

  it('skips cancelled, missing or non-confirmed bookings', async () => {
    bookings.findByIdWithRelations.mockResolvedValueOnce(
      makeBooking({ status: BookingStatus.CANCELLED }),
    );
    await processor.process(makeJob({ bookingId: BOOKING_ID }));

    bookings.findByIdWithRelations.mockResolvedValueOnce(
      makeBooking({ status: BookingStatus.PENDING_PAYMENT }),
    );
    await processor.process(makeJob({ bookingId: BOOKING_ID }));

    bookings.findByIdWithRelations.mockResolvedValueOnce(null);
    await processor.process(makeJob({ bookingId: BOOKING_ID }));

    expect(mail.sendBookingConfirmation).not.toHaveBeenCalled();
  });

  it('ignores unknown job names', async () => {
    await processor.process(
      makeJob({ bookingId: BOOKING_ID }, 'some-other-job'),
    );
    expect(bookings.findByIdWithRelations).not.toHaveBeenCalled();
    expect(mail.sendBookingConfirmation).not.toHaveBeenCalled();
  });

  it('logs failed worker events without throwing', () => {
    expect(() =>
      processor.onFailed(
        makeJob({ bookingId: BOOKING_ID }),
        new Error('smtp down'),
      ),
    ).not.toThrow();
  });
});
