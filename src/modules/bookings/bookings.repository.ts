import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  BookingStatus,
  PaymentStatus,
  Prisma,
} from '../../generated/prisma/client';

export const BOOKING_INCLUDE = {
  table: { select: { id: true, name: true, capacity: true, area: true } },
  customer: { select: { id: true, name: true, email: true } },
} satisfies Prisma.BookingInclude;

export type BookingWithRelations = Prisma.BookingGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;

export interface CreateBookingData {
  customerId: string;
  tableId: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  depositAmountPaisa: number;
  paymentDueAt: Date;
  notes: string | null;
  now: Date;
}

export interface ListBookingsParams {
  skip: number;
  take: number;
  customerId?: string;
  tableId?: string;
  status?: BookingStatus;
  from?: Date;
  to?: Date;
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
   * Creates a PENDING_PAYMENT booking with a server-computed deposit and hold.
   * Inside the transaction, expired holds on the same table are swept first so
   * they no longer occupy the table in the exclusion constraint. Concurrent
   * overlapping inserts are resolved by PostgreSQL's booking_no_overlap
   * exclusion constraint (one wins, the other raises 23P01).
   */
  createWithHoldExpiry(data: CreateBookingData): Promise<BookingWithRelations> {
    return this.prisma.$transaction(async (tx) => {
      await tx.booking.updateMany({
        where: {
          tableId: data.tableId,
          status: BookingStatus.PENDING_PAYMENT,
          paymentDueAt: { lte: data.now },
        },
        data: { status: BookingStatus.EXPIRED },
      });
      await tx.payment.updateMany({
        where: {
          status: PaymentStatus.INITIATED,
          booking: {
            tableId: data.tableId,
            status: BookingStatus.EXPIRED,
          },
        },
        data: {
          status: PaymentStatus.EXPIRED,
          failureReason: 'Booking hold expired',
        },
      });

      return tx.booking.create({
        data: {
          customerId: data.customerId,
          tableId: data.tableId,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
          partySize: data.partySize,
          status: BookingStatus.PENDING_PAYMENT,
          depositAmountPaisa: data.depositAmountPaisa,
          paymentDueAt: data.paymentDueAt,
          notes: data.notes,
        },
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

  async list(
    params: ListBookingsParams,
  ): Promise<{ bookings: BookingWithRelations[]; total: number }> {
    const where: Prisma.BookingWhereInput = {
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.tableId ? { tableId: params.tableId } : {}),
      ...(params.status ? { status: params.status } : {}),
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

  /**
   * Atomically cancels a PENDING_PAYMENT/CONFIRMED booking and cancels any
   * INITIATED payments for it. Returns null if the booking was not in a
   * cancellable state (another request changed it first).
   */
  cancelBooking(
    id: string,
    actorId: string,
    reason: string | null,
    now: Date,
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

      return tx.booking.findUnique({
        where: { id },
        include: BOOKING_INCLUDE,
      });
    });
  }

  updateStatus(
    id: string,
    status: BookingStatus,
    completedAt: Date | null,
  ): Promise<BookingWithRelations> {
    return this.prisma.booking.update({
      where: { id },
      data: {
        status,
        ...(completedAt !== null ? { completedAt } : {}),
      },
      include: BOOKING_INCLUDE,
    });
  }
}
