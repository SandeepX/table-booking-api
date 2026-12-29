import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { BookingStatus, Role, Table } from '../../generated/prisma/client';
import { TablesRepository } from '../tables/tables.repository';
import {
  BookingWithRelations,
  BookingsRepository,
} from './bookings.repository';
import { BookingsService } from './bookings.service';

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const TABLE_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_CUSTOMER_ID = '44444444-4444-4444-8444-444444444444';
const STAFF_ID = '55555555-5555-4555-8555-555555555555';

const HOUR = 60 * 60 * 1000;

const customerActor: AuthenticatedUser = {
  id: CUSTOMER_ID,
  email: 'customer@example.com',
  role: 'CUSTOMER',
};

const staffActor: AuthenticatedUser = {
  id: STAFF_ID,
  email: 'staff@example.com',
  role: 'STAFF',
};

const table: Table = {
  id: TABLE_ID,
  name: 'T1',
  capacity: 4,
  area: 'Window',
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

const futureStart = () => new Date(Date.now() + 24 * HOUR);
const futureEnd = (start: Date) => new Date(start.getTime() + 2 * HOUR);

function makeBooking(
  overrides: Partial<BookingWithRelations> = {},
): BookingWithRelations {
  const startsAt = futureStart();
  return {
    id: BOOKING_ID,
    customerId: CUSTOMER_ID,
    tableId: TABLE_ID,
    startsAt,
    endsAt: futureEnd(startsAt),
    partySize: 2,
    status: BookingStatus.PENDING_PAYMENT,
    depositAmountPaisa: 100_000,
    paymentDueAt: new Date(Date.now() + 15 * 60 * 1000),
    notes: null,
    cancelledAt: null,
    cancelledById: null,
    cancellationReason: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    table: { id: TABLE_ID, name: 'T1', capacity: 4, area: 'Window' },
    customer: {
      id: CUSTOMER_ID,
      name: 'Test Customer',
      email: 'customer@example.com',
    },
    ...overrides,
  };
}

function makeBookingsRepo() {
  return {
    sweepExpiredHolds: jest.fn().mockResolvedValue(0),
    createWithHoldExpiry: jest.fn(),
    findByIdWithRelations: jest.fn(),
    list: jest.fn(),
    cancelBooking: jest.fn(),
    updateStatus: jest.fn(),
  } as unknown as jest.Mocked<BookingsRepository>;
}

function makeTablesRepo() {
  return {
    findById: jest.fn(),
  } as unknown as jest.Mocked<TablesRepository>;
}

function makeConfig(): ConfigService {
  const values: Record<string, number> = {
    DEPOSIT_PER_SEAT_PAISA: 50_000,
    BOOKING_HOLD_MINUTES: 15,
    MAX_BOOKING_DURATION_MINUTES: 240,
    MAX_ADVANCE_BOOKING_DAYS: 60,
    REFUND_CUTOFF_HOURS: 24,
  };
  return {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in values ? values[key] : defaultValue,
    ),
  } as unknown as ConfigService;
}

describe('BookingsService', () => {
  let bookings: jest.Mocked<BookingsRepository>;
  let tables: jest.Mocked<TablesRepository>;
  let service: BookingsService;

  beforeEach(() => {
    bookings = makeBookingsRepo();
    tables = makeTablesRepo();
    service = new BookingsService(bookings, tables, makeConfig());
  });

  describe('create', () => {
    it('creates a PENDING_PAYMENT booking with server-computed deposit and hold', async () => {
      tables.findById.mockResolvedValue(table);
      const created = makeBooking({ notes: 'Birthday' });
      bookings.createWithHoldExpiry.mockResolvedValue(created);
      const startsAt = futureStart();
      const endsAt = futureEnd(startsAt);

      const before = Date.now();
      const result = await service.create(
        {
          tableId: TABLE_ID,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          partySize: 3,
          notes: 'Birthday',
        },
        customerActor,
      );
      const after = Date.now();

      expect(result).toBe(created);
      const arg = bookings.createWithHoldExpiry.mock.calls[0][0];
      expect(arg).toMatchObject({
        customerId: CUSTOMER_ID,
        tableId: TABLE_ID,
        startsAt,
        endsAt,
        partySize: 3,
        depositAmountPaisa: 150_000,
        notes: 'Birthday',
      });
      expect(arg.paymentDueAt.getTime()).toBeGreaterThanOrEqual(
        before + 15 * 60 * 1000,
      );
      expect(arg.paymentDueAt.getTime()).toBeLessThanOrEqual(
        after + 15 * 60 * 1000,
      );
    });

    it('rejects invalid booking windows', async () => {
      const now = Date.now();
      const validStart = new Date(now + 24 * HOUR);
      const cases: Array<{ startsAt: Date; endsAt: Date; code: string }> = [
        { startsAt: new Date(now - HOUR), endsAt: new Date(now + HOUR), code: 'INVALID_TIME_WINDOW' },
        { startsAt: validStart, endsAt: validStart, code: 'INVALID_TIME_WINDOW' },
        { startsAt: validStart, endsAt: new Date(validStart.getTime() + 10 * 60_000), code: 'INVALID_TIME_WINDOW' },
        { startsAt: validStart, endsAt: new Date(validStart.getTime() + 5 * HOUR), code: 'INVALID_TIME_WINDOW' },
        { startsAt: new Date(now + 61 * 24 * HOUR), endsAt: new Date(now + 61 * 24 * HOUR + HOUR), code: 'BOOKING_TOO_FAR_IN_ADVANCE' },
      ];
      for (const testCase of cases) {
        await expect(
          service.create(
            {
              tableId: TABLE_ID,
              startsAt: testCase.startsAt.toISOString(),
              endsAt: testCase.endsAt.toISOString(),
              partySize: 2,
            },
            customerActor,
          ),
        ).rejects.toMatchObject({
          status: 400,
          response: { errorCode: testCase.code },
        });
      }
      expect(tables.findById).not.toHaveBeenCalled();
    });

    it('rejects unknown, inactive or too-small tables', async () => {
      const startsAt = futureStart();
      const endsAt = futureEnd(startsAt);
      const dto = {
        tableId: TABLE_ID,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        partySize: 5,
      };

      tables.findById.mockResolvedValue(null);
      await expect(service.create(dto, customerActor)).rejects.toBeInstanceOf(
        NotFoundException,
      );

      tables.findById.mockResolvedValue({ ...table, isActive: false });
      await expect(service.create(dto, customerActor)).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'TABLE_INACTIVE' },
      });

      tables.findById.mockResolvedValue(table);
      await expect(service.create(dto, customerActor)).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'PARTY_TOO_LARGE' },
      });
      expect(bookings.createWithHoldExpiry).not.toHaveBeenCalled();
    });

    it('maps an exclusion constraint violation to 409 BOOKING_CONFLICT', async () => {
      tables.findById.mockResolvedValue(table);
      bookings.createWithHoldExpiry.mockRejectedValue({
        code: 'P2004',
        meta: { driverAdapterError: { cause: { code: '23P01', constraint: 'booking_no_overlap' } } },
      });
      const startsAt = futureStart();

      await expect(
        service.create(
          {
            tableId: TABLE_ID,
            startsAt: startsAt.toISOString(),
            endsAt: futureEnd(startsAt).toISOString(),
            partySize: 2,
          },
          customerActor,
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'BOOKING_CONFLICT' },
      });
    });

    it('rethrows unexpected repository errors', async () => {
      tables.findById.mockResolvedValue(table);
      bookings.createWithHoldExpiry.mockRejectedValue(new Error('db down'));
      const startsAt = futureStart();

      await expect(
        service.create(
          {
            tableId: TABLE_ID,
            startsAt: startsAt.toISOString(),
            endsAt: futureEnd(startsAt).toISOString(),
            partySize: 2,
          },
          customerActor,
        ),
      ).rejects.toThrow('db down');
    });
  });

  describe('list', () => {
    it('sweeps expired holds and forces customers to their own bookings', async () => {
      const booking = makeBooking();
      bookings.list.mockResolvedValue({ bookings: [booking], total: 25 });

      const result = await service.list(
        {
          page: 2,
          limit: 10,
          customerId: OTHER_CUSTOMER_ID,
          tableId: TABLE_ID,
          status: BookingStatus.PENDING_PAYMENT,
          from: new Date(Date.now() + HOUR).toISOString(),
          to: new Date(Date.now() + 48 * HOUR).toISOString(),
        },
        customerActor,
      );

      expect(bookings.sweepExpiredHolds).toHaveBeenCalledTimes(1);
      expect(bookings.list).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 10,
          take: 10,
          customerId: CUSTOMER_ID,
          tableId: TABLE_ID,
          status: BookingStatus.PENDING_PAYMENT,
        }),
      );
      expect(result.meta).toEqual({
        total: 25,
        page: 2,
        limit: 10,
        totalPages: 3,
        hasNextPage: true,
        hasPreviousPage: true,
      });
    });

    it('lets staff filter by any customerId', async () => {
      bookings.list.mockResolvedValue({ bookings: [], total: 0 });

      await service.list(
        { page: 1, limit: 20, customerId: OTHER_CUSTOMER_ID },
        staffActor,
      );

      expect(bookings.list).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: OTHER_CUSTOMER_ID }),
      );
    });

    it('rejects from > to', async () => {
      await expect(
        service.list(
          {
            page: 1,
            limit: 20,
            from: new Date(Date.now() + 5 * HOUR).toISOString(),
            to: new Date(Date.now() + HOUR).toISOString(),
          },
          customerActor,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(bookings.list).not.toHaveBeenCalled();
    });
  });

  describe('getById', () => {
    it('returns own bookings to customers and any booking to staff', async () => {
      const booking = makeBooking();
      bookings.findByIdWithRelations.mockResolvedValue(booking);

      await expect(
        service.getById(BOOKING_ID, customerActor),
      ).resolves.toBe(booking);
      await expect(
        service.getById(BOOKING_ID, staffActor),
      ).resolves.toBe(booking);
    });

    it("hides other customers' bookings behind 404", async () => {
      bookings.findByIdWithRelations.mockResolvedValue(
        makeBooking({ customerId: OTHER_CUSTOMER_ID }),
      );

      await expect(
        service.getById(BOOKING_ID, customerActor),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws 404 when missing', async () => {
      bookings.findByIdWithRelations.mockResolvedValue(null);
      await expect(
        service.getById(BOOKING_ID, staffActor),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('cancel', () => {
    it('cancels an own future booking and passes actor/reason to the repository', async () => {
      const booking = makeBooking();
      const cancelled = makeBooking({
        status: BookingStatus.CANCELLED,
        cancelledById: CUSTOMER_ID,
        cancellationReason: 'Plans changed',
        cancelledAt: new Date(),
      });
      bookings.findByIdWithRelations.mockResolvedValue(booking);
      bookings.cancelBooking.mockResolvedValue(cancelled);

      const result = await service.cancel(
        BOOKING_ID,
        { reason: 'Plans changed' },
        customerActor,
      );

      expect(result).toBe(cancelled);
      expect(bookings.cancelBooking).toHaveBeenCalledWith(
        BOOKING_ID,
        CUSTOMER_ID,
        'Plans changed',
        expect.any(Date),
        24,
      );
    });

    it('treats an already cancelled booking as idempotent', async () => {
      const booking = makeBooking({ status: BookingStatus.CANCELLED });
      bookings.findByIdWithRelations.mockResolvedValue(booking);

      await expect(
        service.cancel(BOOKING_ID, {}, customerActor),
      ).resolves.toBe(booking);
      expect(bookings.cancelBooking).not.toHaveBeenCalled();
    });

    it("returns 404 for another customer's booking", async () => {
      bookings.findByIdWithRelations.mockResolvedValue(
        makeBooking({ customerId: OTHER_CUSTOMER_ID }),
      );
      await expect(
        service.cancel(BOOKING_ID, {}, customerActor),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects cancelling expired/completed/no-show bookings', async () => {
      for (const status of [
        BookingStatus.EXPIRED,
        BookingStatus.COMPLETED,
        BookingStatus.NO_SHOW,
      ]) {
        bookings.findByIdWithRelations.mockResolvedValue(
          makeBooking({ status }),
        );
        await expect(
          service.cancel(BOOKING_ID, {}, customerActor),
        ).rejects.toMatchObject({
          status: 409,
          response: { errorCode: 'BOOKING_NOT_CANCELLABLE' },
        });
      }
      expect(bookings.cancelBooking).not.toHaveBeenCalled();
    });

    it('prevents customers cancelling a booking that already started, but allows staff', async () => {
      const started = makeBooking({
        status: BookingStatus.CONFIRMED,
        startsAt: new Date(Date.now() - HOUR),
        endsAt: new Date(Date.now() + HOUR),
      });
      bookings.findByIdWithRelations.mockResolvedValue(started);

      await expect(
        service.cancel(BOOKING_ID, {}, customerActor),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'BOOKING_ALREADY_STARTED' },
      });
      expect(bookings.cancelBooking).not.toHaveBeenCalled();

      bookings.cancelBooking.mockResolvedValue(
        makeBooking({ status: BookingStatus.CANCELLED }),
      );
      await expect(
        service.cancel(BOOKING_ID, {}, staffActor),
      ).resolves.toMatchObject({ status: BookingStatus.CANCELLED });
    });

    it('handles a race where the booking changed state before the atomic update', async () => {
      bookings.findByIdWithRelations
        .mockResolvedValueOnce(makeBooking())
        .mockResolvedValueOnce(
          makeBooking({ status: BookingStatus.CANCELLED }),
        );
      bookings.cancelBooking.mockResolvedValue(null);

      await expect(
        service.cancel(BOOKING_ID, {}, customerActor),
      ).resolves.toMatchObject({ status: BookingStatus.CANCELLED });
    });

    it('returns 409 if the atomic cancel lost the race to a non-cancel state', async () => {
      bookings.findByIdWithRelations
        .mockResolvedValueOnce(makeBooking())
        .mockResolvedValueOnce(makeBooking({ status: BookingStatus.EXPIRED }));
      bookings.cancelBooking.mockResolvedValue(null);

      await expect(
        service.cancel(BOOKING_ID, {}, customerActor),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('updateStatus', () => {
    it('throws 404 when the booking is missing', async () => {
      bookings.findByIdWithRelations.mockResolvedValue(null);
      await expect(
        service.updateStatus(BOOKING_ID, { status: 'COMPLETED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('is idempotent when the booking already has the requested status', async () => {
      const booking = makeBooking({ status: BookingStatus.COMPLETED });
      bookings.findByIdWithRelations.mockResolvedValue(booking);

      await expect(
        service.updateStatus(BOOKING_ID, { status: 'COMPLETED' }),
      ).resolves.toBe(booking);
      expect(bookings.updateStatus).not.toHaveBeenCalled();
    });

    it('rejects transitions from anything other than CONFIRMED', async () => {
      for (const status of [
        BookingStatus.PENDING_PAYMENT,
        BookingStatus.CANCELLED,
        BookingStatus.EXPIRED,
      ]) {
        bookings.findByIdWithRelations.mockResolvedValue(makeBooking({ status }));
        await expect(
          service.updateStatus(BOOKING_ID, { status: 'COMPLETED' }),
        ).rejects.toMatchObject({
          status: 409,
          response: { errorCode: 'INVALID_STATUS_TRANSITION' },
        });
      }
      expect(bookings.updateStatus).not.toHaveBeenCalled();
    });

    it('rejects marking a future booking COMPLETED or NO_SHOW', async () => {
      bookings.findByIdWithRelations.mockResolvedValue(
        makeBooking({ status: BookingStatus.CONFIRMED }),
      );

      for (const status of ['COMPLETED', 'NO_SHOW'] as const) {
        await expect(
          service.updateStatus(BOOKING_ID, { status }),
        ).rejects.toMatchObject({
          status: 409,
          response: { errorCode: 'BOOKING_NOT_STARTED' },
        });
      }
      expect(bookings.updateStatus).not.toHaveBeenCalled();
    });

    it('marks started CONFIRMED bookings COMPLETED with completedAt or NO_SHOW without it', async () => {
      const started = new Date(Date.now() - HOUR);
      const confirmed = makeBooking({
        status: BookingStatus.CONFIRMED,
        startsAt: started,
        endsAt: new Date(started.getTime() + 2 * HOUR),
      });
      bookings.findByIdWithRelations.mockResolvedValue(confirmed);
      bookings.updateStatus.mockResolvedValue(
        makeBooking({ status: BookingStatus.COMPLETED }),
      );

      await service.updateStatus(BOOKING_ID, { status: 'COMPLETED' });
      expect(bookings.updateStatus).toHaveBeenCalledWith(
        BOOKING_ID,
        BookingStatus.COMPLETED,
        expect.any(Date),
        expect.any(Date),
      );

      bookings.updateStatus.mockClear();
      bookings.updateStatus.mockResolvedValue(
        makeBooking({ status: BookingStatus.NO_SHOW }),
      );
      await service.updateStatus(BOOKING_ID, { status: 'NO_SHOW' });
      expect(bookings.updateStatus).toHaveBeenCalledWith(
        BOOKING_ID,
        BookingStatus.NO_SHOW,
        null,
        expect.any(Date),
      );
    });

    it('returns 409 when the conditional status update loses a race with cancellation', async () => {
      const started = new Date(Date.now() - HOUR);
      bookings.findByIdWithRelations
        .mockResolvedValueOnce(
          makeBooking({
            status: BookingStatus.CONFIRMED,
            startsAt: started,
            endsAt: new Date(started.getTime() + 2 * HOUR),
          }),
        )
        .mockResolvedValueOnce(makeBooking({ status: BookingStatus.CANCELLED }));
      bookings.updateStatus.mockResolvedValue(null);

      await expect(
        service.updateStatus(BOOKING_ID, { status: 'COMPLETED' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { errorCode: 'INVALID_STATUS_TRANSITION' },
      });
    });
  });
});
