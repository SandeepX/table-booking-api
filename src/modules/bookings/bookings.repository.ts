import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BOOKING_INCLUDE,
  BookingWithRelations,
} from '../../common/prisma/booking-include';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  BookingSource,
  BookingStatus,
  PaymentStatus,
  Prisma,
  RefundStatus,
} from '../../generated/prisma/client';
import { blockingBookingWhere } from '../tables/tables.repository';

export { BOOKING_INCLUDE };
export type { BookingWithRelations };

export interface CreateBookingData {
  customerId: string | null;
  source: BookingSource;
  guestName: string | null;
  guestPhone: string | null;
  guestEmail: string | null;
  tableId: string;
  /** Extra tables joined to hold a large party (may be empty). */
  extraTableIds: string[];
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  status: BookingStatus;
  depositAmountPaisa: number;
  paymentDueAt: Date | null;
  notes: string | null;
  checkInCode: string | null;
  language: string;
  promoCodeId: string | null;
  discountAmountPaisa: number;
  specialEventId: string | null;
  now: Date;
}

export interface RescheduleBookingData {
  id: string;
  tableId: string;
  extraTableIds: string[];
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  depositAmountPaisa: number;
  notes?: string | null;
  cancelInitiatedPayments: boolean;
  now: Date;
}

export interface ListBookingsParams {
  skip: number;
  take: number;
  customerId?: string;
  branchId?: string;
  tableId?: string;
  status?: BookingStatus;
  from?: Date;
  to?: Date;
  date?: string;
  source?: BookingSource;
}

@Injectable()
export class BookingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lazily marks unpaid holds past their paymentDueAt as EXPIRED. The partial
   * exclusion constraint only covers PENDING_PAYMENT/CONFIRMED, so this frees
   * the table for new bookings.
   */
  async sweepExpiredHolds(now: Date): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.booking.updateMany({
        where: {
          status: BookingStatus.PENDING_PAYMENT,
          paymentDueAt: { lte: now },
        },
        data: { status: BookingStatus.EXPIRED },
      });
      // Pending gateway attempts for expired holds can never confirm the booking.
      await tx.payment.updateMany({
        where: {
          status: PaymentStatus.INITIATED,
          booking: { status: BookingStatus.EXPIRED },
        },
        data: {
          status: PaymentStatus.EXPIRED,
          failureReason: 'Booking hold expired',
        },
      });
      return result.count;
    });
  }

  /**
   * Creates a booking (PENDING_PAYMENT online hold or CONFIRMED staff booking).
   * Locks the Table row so an admin cannot change capacity/active state in the
   * middle of the create. Concurrent overlapping inserts are resolved by the
   * PostgreSQL booking_no_overlap exclusion constraint.
   */
  createBooking(data: CreateBookingData): Promise<BookingWithRelations> {
    return this.prisma.$transaction(async (tx) => {
      const extraTableIds = Array.from(
        new Set(data.extraTableIds.filter((id) => id !== data.tableId)),
      );
      const allTableIds = [data.tableId, ...extraTableIds].sort();
      for (const tableId of allTableIds) {
        await tx.$queryRaw`SELECT id FROM "Table" WHERE id = ${tableId} FOR UPDATE`;
      }
      const tables = await tx.table.findMany({
        where: { id: { in: allTableIds } },
      });
      const primary = tables.find((entry) => entry.id === data.tableId);
      if (!primary) {
        throw new NotFoundException('Table not found', {
          errorCode: 'TABLE_NOT_FOUND',
        });
      }
      for (const table of tables) {
        if (!table.isActive) {
          throw new ConflictException('Table is not available for booking', {
            errorCode: 'TABLE_INACTIVE',
          });
        }
        if (table.branchId !== primary.branchId) {
          throw new BadRequestException(
            'Joined tables must belong to the same branch',
            { errorCode: 'TABLE_BRANCH_MISMATCH' },
          );
        }
      }
      const totalCapacity = tables.reduce(
        (sum, table) => sum + table.capacity,
        0,
      );
      if (data.partySize > totalCapacity) {
        throw new BadRequestException(
          extraTableIds.length > 0
            ? `partySize exceeds the joined table capacity (${totalCapacity})`
            : `partySize exceeds table capacity (${totalCapacity})`,
          { errorCode: 'PARTY_TOO_LARGE' },
        );
      }

      if (data.promoCodeId) {
        const claimed = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE "PromoCode"
          SET "usedCount" = "usedCount" + 1, "updatedAt" = NOW()
          WHERE id = ${data.promoCodeId}::uuid
            AND "isActive" = true
            AND ("maxUses" IS NULL OR "usedCount" < "maxUses")
            AND ("validUntil" IS NULL OR "validUntil" > ${data.now})
          RETURNING id
        `;
        if (claimed.length === 0) {
          throw new ConflictException('Promo code is no longer available', {
            errorCode: 'PROMO_UNAVAILABLE',
          });
        }
      }

      if (data.status === BookingStatus.PENDING_PAYMENT) {
        await tx.booking.updateMany({
          where: {
            tableId: { in: allTableIds },
            status: BookingStatus.PENDING_PAYMENT,
            paymentDueAt: { lte: data.now },
          },
          data: { status: BookingStatus.EXPIRED },
        });
        await tx.payment.updateMany({
          where: {
            status: PaymentStatus.INITIATED,
            booking: {
              tableId: { in: allTableIds },
              status: BookingStatus.EXPIRED,
            },
          },
          data: {
            status: PaymentStatus.EXPIRED,
            failureReason: 'Booking hold expired',
          },
        });
      }

      // The DB exclusion constraint only guards the primary table. Locked
      // tables + this check guard extra tables and tables joined elsewhere.
      const overlap = {
        startsAt: { lt: data.endsAt },
        endsAt: { gt: data.startsAt },
        ...blockingBookingWhere(data.now),
      };
      if (extraTableIds.length > 0) {
        const conflict = await tx.booking.findFirst({
          where: {
            AND: [
              overlap,
              {
                OR: [
                  { tableId: { in: extraTableIds } },
                  { joinedTables: { some: { tableId: { in: allTableIds } } } },
                ],
              },
            ],
          },
          select: { id: true },
        });
        if (conflict) {
          throw new ConflictException(
            'The selected table is not available for that time slot',
            { errorCode: 'BOOKING_CONFLICT' },
          );
        }
      } else {
        const joinedConflict = await tx.booking.findFirst({
          where: {
            AND: [
              overlap,
              { joinedTables: { some: { tableId: { in: allTableIds } } } },
            ],
          },
          select: { id: true },
        });
        if (joinedConflict) {
          throw new ConflictException(
            'The selected table is not available for that time slot',
            { errorCode: 'BOOKING_CONFLICT' },
          );
        }
      }

      return tx.booking.create({
        data: {
          customerId: data.customerId,
          source: data.source,
          guestName: data.guestName,
          guestPhone: data.guestPhone,
          guestEmail: data.guestEmail,
          tableId: data.tableId,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
          partySize: data.partySize,
          status: data.status,
          depositAmountPaisa: data.depositAmountPaisa,
          paymentDueAt: data.paymentDueAt,
          notes: data.notes,
          checkInCode: data.checkInCode,
          language: data.language,
          promoCodeId: data.promoCodeId,
          discountAmountPaisa: data.discountAmountPaisa,
          specialEventId: data.specialEventId,
          ...(extraTableIds.length > 0
            ? {
                joinedTables: {
                  create: extraTableIds.map((tableId) => ({ tableId })),
                },
              }
            : {}),
        },
        include: BOOKING_INCLUDE,
      });
    });
  }

  /**
   * Atomically applies a reschedule: locks both old and new tables, sweeps
   * expired holds, verifies the new table's capacity/active state, updates the
   * booking and invalidates initiated payments when the deposit changed.
   */
  async reschedule(
    data: RescheduleBookingData,
  ): Promise<BookingWithRelations | null> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.booking.findUnique({
        where: { id: data.id },
        select: { tableId: true, status: true, startsAt: true },
      });
      if (!current) {
        throw new NotFoundException('Booking not found', {
          errorCode: 'BOOKING_NOT_FOUND',
        });
      }

      const extraTableIds = Array.from(
        new Set(data.extraTableIds.filter((id) => id !== data.tableId)),
      );
      const newTableIds = [data.tableId, ...extraTableIds];
      const tableIds = Array.from(
        new Set([current.tableId, ...newTableIds]),
      ).sort();
      for (const tableId of tableIds) {
        await tx.$queryRaw`SELECT id FROM "Table" WHERE id = ${tableId} FOR UPDATE`;
      }

      // New table checks (always enforce active + capacity)
      const tables = await tx.table.findMany({
        where: { id: { in: newTableIds } },
      });
      const primary = tables.find((entry) => entry.id === data.tableId);
      if (!primary) {
        throw new NotFoundException('Table not found', {
          errorCode: 'TABLE_NOT_FOUND',
        });
      }
      for (const table of tables) {
        if (!table.isActive) {
          throw new ConflictException('Table is not available for booking', {
            errorCode: 'TABLE_INACTIVE',
          });
        }
        if (table.branchId !== primary.branchId) {
          throw new BadRequestException(
            'Joined tables must belong to the same branch',
            { errorCode: 'TABLE_BRANCH_MISMATCH' },
          );
        }
      }
      const totalCapacity = tables.reduce(
        (sum, table) => sum + table.capacity,
        0,
      );
      if (data.partySize > totalCapacity) {
        throw new BadRequestException(
          extraTableIds.length > 0
            ? `partySize exceeds the joined table capacity (${totalCapacity})`
            : `partySize exceeds table capacity (${totalCapacity})`,
          { errorCode: 'PARTY_TOO_LARGE' },
        );
      }

      // Joined/extra tables and tables joined by other bookings must not overlap.
      const overlap = {
        id: { not: data.id },
        startsAt: { lt: data.endsAt },
        endsAt: { gt: data.startsAt },
        ...blockingBookingWhere(data.now),
      };
      const conflict = await tx.booking.findFirst({
        where: {
          AND: [
            overlap,
            {
              OR: [
                ...(extraTableIds.length > 0
                  ? [{ tableId: { in: extraTableIds } }]
                  : []),
                {
                  joinedTables: {
                    some: { tableId: { in: newTableIds } },
                  },
                },
              ],
            },
          ],
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException(
          'The selected table is not available for that time slot',
          { errorCode: 'BOOKING_CONFLICT' },
        );
      }

      // Expired holds on the affected tables must not block the new slot.
      await tx.booking.updateMany({
        where: {
          tableId: { in: tableIds },
          status: BookingStatus.PENDING_PAYMENT,
          paymentDueAt: { lte: data.now },
        },
        data: { status: BookingStatus.EXPIRED },
      });
      await tx.payment.updateMany({
        where: {
          status: PaymentStatus.INITIATED,
          booking: {
            tableId: { in: tableIds },
            status: BookingStatus.EXPIRED,
          },
        },
        data: {
          status: PaymentStatus.EXPIRED,
          failureReason: 'Booking hold expired',
        },
      });

      const updated = await tx.booking.updateMany({
        where: {
          id: data.id,
          status: { in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED] },
        },
        data: {
          tableId: data.tableId,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
          partySize: data.partySize,
          depositAmountPaisa: data.depositAmountPaisa,
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
        },
      });
      if (updated.count === 0) return null;

      if (data.extraTableIds !== undefined || data.tableId !== current.tableId) {
        await tx.bookingTable.deleteMany({ where: { bookingId: data.id } });
        if (extraTableIds.length > 0) {
          await tx.bookingTable.createMany({
            data: extraTableIds.map((tableId) => ({
              bookingId: data.id,
              tableId,
            })),
          });
        }
      }

      if (data.cancelInitiatedPayments) {
        await tx.payment.updateMany({
          where: { bookingId: data.id, status: PaymentStatus.INITIATED },
          data: {
            status: PaymentStatus.CANCELLED,
            failureReason: 'Booking was rescheduled',
          },
        });
      }

      return tx.booking.findUniqueOrThrow({
        where: { id: data.id },
        include: BOOKING_INCLUDE,
      });
    });
  }

  findByIdWithRelations(id: string): Promise<BookingWithRelations | null> {
    return this.prisma.booking.findUnique({
      where: { id },
      include: BOOKING_INCLUDE,
    });
  }

  findByCheckInCode(code: string): Promise<BookingWithRelations | null> {
    return this.prisma.booking.findUnique({
      where: { checkInCode: code },
      include: BOOKING_INCLUDE,
    });
  }

  async list(
    params: ListBookingsParams,
  ): Promise<{ bookings: BookingWithRelations[]; total: number }> {
    const where: Prisma.BookingWhereInput = {
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.branchId ? { table: { branchId: params.branchId } } : {}),
      ...(params.tableId ? { tableId: params.tableId } : {}),
      ...(params.status ? { status: params.status } : {}),
      ...(params.source ? { source: params.source } : {}),
      ...(params.date
        ? {
            startsAt: {
              gte: new Date(`${params.date}T00:00:00.000+05:45`),
              lt: new Date(
                new Date(`${params.date}T00:00:00.000+05:45`).getTime() + 86_400_000,
              ),
            },
          }
        : {}),
      ...(params.from || params.to
        ? {
            startsAt: {
              ...(params.from ? { gte: params.from } : {}),
              ...(params.to ? { lte: params.to } : {}),
            },
          }
        : {}),
    };

    const [bookings, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        include: BOOKING_INCLUDE,
        orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }],
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.booking.count({ where }),
    ]);

    return { bookings, total };
  }

  /** All bookings overlapping an NPT calendar day, for the staff day timeline. */
  listForDay(date: string, branchId?: string): Promise<BookingWithRelations[]> {
    const dayStart = new Date(`${date}T00:00:00.000+05:45`);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    return this.prisma.booking.findMany({
      where: {
        startsAt: { lt: dayEnd },
        endsAt: { gt: dayStart },
        ...(branchId ? { table: { branchId } } : {}),
        status: {
          in: [
            BookingStatus.PENDING_PAYMENT,
            BookingStatus.CONFIRMED,
            BookingStatus.COMPLETED,
            BookingStatus.NO_SHOW,
          ],
        },
      },
      include: BOOKING_INCLUDE,
      orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Atomically cancels a PENDING_PAYMENT/CONFIRMED booking, cancels any
   * INITIATED payments, and records refund eligibility on COMPLETED payments:
   * full refund when cancelled at least refundCutoffHours before startsAt,
   * otherwise NOT_ELIGIBLE. Returns null if the booking was not in a
   * cancellable state (another request changed it first).
   */
  cancelBooking(
    id: string,
    actorId: string,
    reason: string | null,
    now: Date,
    refundCutoffHours: number,
  ): Promise<BookingWithRelations | null> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.booking.updateMany({
        where: {
          id,
          status: { in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED] },
        },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: now,
          cancelledById: actorId,
          cancellationReason: reason,
        },
      });
      if (updated.count === 0) return null;

      await tx.payment.updateMany({
        where: { bookingId: id, status: PaymentStatus.INITIATED },
        data: {
          status: PaymentStatus.CANCELLED,
          failureReason: 'Booking cancelled',
        },
      });

      const booking = await tx.booking.findUniqueOrThrow({
        where: { id },
        select: { startsAt: true },
      });
      const fullRefund =
        booking.startsAt.getTime() - now.getTime() >=
        refundCutoffHours * 60 * 60 * 1000;
      const completedPayments = await tx.payment.findMany({
        where: { bookingId: id, status: PaymentStatus.COMPLETED },
        select: { id: true, amountPaisa: true },
      });
      for (const payment of completedPayments) {
        await tx.payment.update({
          where: { id: payment.id },
          data: fullRefund
            ? {
                refundStatus: RefundStatus.PENDING,
                refundAmountPaisa: payment.amountPaisa,
                refundedAt: null,
                refundedById: null,
                refundReference: null,
                refundNote: null,
              }
            : {
                refundStatus: RefundStatus.NOT_ELIGIBLE,
                refundAmountPaisa: 0,
                refundedAt: null,
                refundedById: null,
                refundReference: null,
                refundNote: null,
              },
        });
      }

      return tx.booking.findUniqueOrThrow({
        where: { id },
        include: BOOKING_INCLUDE,
      });
    });
  }

  /**
   * Atomically transitions a started CONFIRMED booking to COMPLETED/NO_SHOW.
   * Rechecks status and startsAt in the conditional UPDATE so a concurrent
   * cancellation or premature terminal transition cannot win the race.
   */
  async updateStatus(
    id: string,
    status: BookingStatus,
    completedAt: Date | null,
    now: Date,
  ): Promise<BookingWithRelations | null> {
    const updated = await this.prisma.booking.updateMany({
      where: {
        id,
        status: BookingStatus.CONFIRMED,
        startsAt: { lte: now },
      },
      data: {
        status,
        ...(completedAt !== null ? { completedAt } : {}),
      },
    });
    if (updated.count === 0) return null;
    return this.findByIdWithRelations(id);
  }

  /** Records guest arrival (check-in or seated) on a CONFIRMED booking. */
  async markArrival(
    id: string,
    state: 'CHECK_IN' | 'SEAT',
    now: Date,
  ): Promise<BookingWithRelations | null> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.booking.findUnique({
        where: { id },
        select: { status: true, checkedInAt: true },
      });
      if (!current || current.status !== BookingStatus.CONFIRMED) return null;
      await tx.booking.update({
        where: { id },
        data:
          state === 'CHECK_IN'
            ? { checkedInAt: current.checkedInAt ?? now }
            : { checkedInAt: current.checkedInAt ?? now, seatedAt: now },
      });
      return tx.booking.findUniqueOrThrow({
        where: { id },
        include: BOOKING_INCLUDE,
      });
    });
  }
}
