import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { isUniqueConstraintError } from '../../common/utils/database-errors';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  RefundStatus,
} from '../../generated/prisma/client';
import { PaginationParams } from '../../common/dto/pagination-query.dto';
import { RefundStatusFilter } from './dto/refund-query.dto';

export const PAYMENT_INCLUDE = {
  booking: {
    select: {
      id: true,
      customerId: true,
      status: true,
      startsAt: true,
      endsAt: true,
      depositAmountPaisa: true,
      paymentDueAt: true,
      table: { select: { id: true, name: true, branchId: true } },
    },
  },
} satisfies Prisma.PaymentInclude;

export type PaymentWithBooking = Prisma.PaymentGetPayload<{
  include: typeof PAYMENT_INCLUDE;
}>;

export const REFUND_QUEUE_INCLUDE = {
  booking: {
    select: {
      id: true,
      status: true,
      startsAt: true,
      cancelledAt: true,
      cancellationReason: true,
      customer: { select: { id: true, name: true, email: true, phone: true } },
      table: { select: { id: true, name: true, branchId: true } },
    },
  },
  refundedBy: { select: { id: true, name: true } },
} satisfies Prisma.PaymentInclude;

export type RefundQueueItem = Prisma.PaymentGetPayload<{
  include: typeof REFUND_QUEUE_INCLUDE;
}>;

export interface BookingForPayment {
  id: string;
  customerId: string | null;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  status: BookingStatus;
  paymentDueAt: Date | null;
  tableId: string;
  startsAt: Date;
  endsAt: Date;
  depositAmountPaisa: number;
  customer: { id: string; name: string; email: string; phone: string | null } | null;
  table: { id: string; name: string };
}

export type BookingNotConfirmableReason =
  | 'booking_expired'
  | 'booking_cancelled'
  | 'already_confirmed'
  | 'not_payable';

export type CompletePaymentResult =
  | { kind: 'completed'; payment: PaymentWithBooking }
  | { kind: 'already_completed'; payment: PaymentWithBooking }
  | { kind: 'not_initiated'; payment: PaymentWithBooking | null }
  | {
      kind: 'booking_not_confirmable';
      payment: PaymentWithBooking;
      reason: BookingNotConfirmableReason;
    };

class BookingNotConfirmableError extends Error {
  constructor(readonly bookingId: string) {
    super('Booking is not confirmable');
    this.name = 'BookingNotConfirmableError';
  }
}

export interface CompletePaymentInput {
  paymentId: string;
  bookingId: string;
  transactionId: string | null;
  rawResponse: unknown;
  now: Date;
}

@Injectable()
export class PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findBookingForPayment(bookingId: string): Promise<BookingForPayment | null> {
    return this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        customerId: true,
        guestName: true,
        guestEmail: true,
        guestPhone: true,
        status: true,
        paymentDueAt: true,
        tableId: true,
        startsAt: true,
        endsAt: true,
        depositAmountPaisa: true,
        customer: {
          select: { id: true, name: true, email: true, phone: true },
        },
        table: { select: { id: true, name: true } },
      },
    });
  }

  /**
   * Creates a new INITIATED payment and supersedes any other INITIATED
   * attempts for the same booking so only one gateway checkout is live.
   */
  createInitiated(data: {
    bookingId: string;
    provider: PaymentProvider;
    amountPaisa: number;
  }): Promise<PaymentWithBooking> {
    return this.prisma.$transaction(async (tx) => {
      await tx.payment.updateMany({
        where: {
          bookingId: data.bookingId,
          status: PaymentStatus.INITIATED,
        },
        data: {
          status: PaymentStatus.CANCELLED,
          failureReason: 'Superseded by a new payment attempt',
        },
      });
      return tx.payment.create({
        data: {
          bookingId: data.bookingId,
          provider: data.provider,
          amountPaisa: data.amountPaisa,
          status: PaymentStatus.INITIATED,
        },
        include: PAYMENT_INCLUDE,
      });
    });
  }

  attachProviderDetails(
    id: string,
    data: {
      providerRef: string | null;
      providerPaymentUrl: string | null;
      expiresAt: Date | null;
      rawResponse?: unknown;
    },
  ): Promise<PaymentWithBooking> {
    return this.prisma.payment.update({
      where: { id },
      data: {
        providerRef: data.providerRef,
        providerPaymentUrl: data.providerPaymentUrl,
        expiresAt: data.expiresAt,
        ...(data.rawResponse !== undefined
          ? { rawResponse: data.rawResponse as Prisma.InputJsonValue }
          : {}),
      },
      include: PAYMENT_INCLUDE,
    });
  }

  findByIdWithBooking(id: string): Promise<PaymentWithBooking | null> {
    return this.prisma.payment.findUnique({
      where: { id },
      include: PAYMENT_INCLUDE,
    });
  }

  findByProviderRef(
    provider: PaymentProvider,
    providerRef: string,
  ): Promise<PaymentWithBooking | null> {
    return this.prisma.payment.findUnique({
      where: { provider_providerRef: { provider, providerRef } },
      include: PAYMENT_INCLUDE,
    });
  }

  /** Marks an INITIATED payment FAILED/EXPIRED/CANCELLED; no-op otherwise. */
  async markNotCompleted(
    id: string,
    status: PaymentStatus,
    failureReason: string,
  ): Promise<void> {
    await this.prisma.payment.updateMany({
      where: { id, status: PaymentStatus.INITIATED },
      data: { status, failureReason },
    });
  }

  /**
   * Atomically confirms a booking (PENDING_PAYMENT -> CONFIRMED) and moves the
   * gateway-verified payment INITIATED -> COMPLETED.
   *
   * The booking row is claimed first (conditional UPDATE ... WHERE
   * status = PENDING_PAYMENT): concurrent completions for the same booking
   * serialise on that row lock, so exactly one payment can transition the
   * booking and every other attempt cleanly rolls back to a failure outcome.
   * The partial unique index payment_one_completed_per_booking is the final
   * database backstop. Cancelled / expired / already-started bookings are
   * never confirmed, and only the winning INITIATED -> COMPLETED transition
   * returns `completed` (the signal to enqueue the confirmation email once).
   */
  async completeAndConfirm(
    input: CompletePaymentInput,
  ): Promise<CompletePaymentResult> {
    const { paymentId, bookingId, transactionId, rawResponse, now } = input;
    try {
      return await this.prisma.$transaction<CompletePaymentResult>(
        async (tx) => {
          const existing = await tx.payment.findUnique({
            where: { id: paymentId },
            select: { status: true },
          });
          if (!existing) {
            return { kind: 'not_initiated', payment: null };
          }
          if (existing.status === PaymentStatus.COMPLETED) {
            const payment = await tx.payment.findUniqueOrThrow({
              where: { id: paymentId },
              include: PAYMENT_INCLUDE,
            });
            return { kind: 'already_completed', payment };
          }
          if (existing.status !== PaymentStatus.INITIATED) {
            const payment = await tx.payment.findUnique({
              where: { id: paymentId },
              include: PAYMENT_INCLUDE,
            });
            return { kind: 'not_initiated', payment };
          }

          const confirmed = await tx.booking.updateMany({
            where: {
              id: bookingId,
              status: BookingStatus.PENDING_PAYMENT,
              OR: [{ paymentDueAt: null }, { paymentDueAt: { gt: now } }],
            },
            data: {
              status: BookingStatus.CONFIRMED,
              paymentDueAt: null,
            },
          });
          if (confirmed.count === 0) {
            // Roll back and classify why (expired hold, cancelled, etc.).
            throw new BookingNotConfirmableError(bookingId);
          }

          const claimed = await tx.payment.updateMany({
            where: { id: paymentId, status: PaymentStatus.INITIATED },
            data: {
              status: PaymentStatus.COMPLETED,
              providerTransactionId: transactionId,
              verifiedAt: now,
              failureReason: null,
              rawResponse: rawResponse as Prisma.InputJsonValue,
            },
          });
          if (claimed.count === 0) {
            throw new BookingNotConfirmableError(bookingId);
          }

          await tx.payment.updateMany({
            where: {
              bookingId,
              id: { not: paymentId },
              status: PaymentStatus.INITIATED,
            },
            data: {
              status: PaymentStatus.CANCELLED,
              failureReason: 'Another payment was completed for this booking',
            },
          });

          const payment = await tx.payment.findUniqueOrThrow({
            where: { id: paymentId },
            include: PAYMENT_INCLUDE,
          });
          return { kind: 'completed', payment };
        },
      );
    } catch (error) {
      if (error instanceof BookingNotConfirmableError) {
        return this.handleUnconfirmableBooking(input);
      }
      // Backstop: another transaction hit the one-completed-payment index.
      if (isUniqueConstraintError(error)) {
        return this.handleUnconfirmableBooking(input);
      }
      throw error;
    }
  }

  private async handleUnconfirmableBooking(
    input: CompletePaymentInput,
  ): Promise<CompletePaymentResult> {
    const { paymentId, bookingId, now } = input;

    // If our payment already reached COMPLETED (e.g. a concurrent duplicate
    // callback lost the race), this is an idempotent success.
    const paymentBefore = await this.findByIdWithBooking(paymentId);
    if (!paymentBefore) {
      throw new Error(`Payment ${paymentId} disappeared during completion`);
    }
    if (paymentBefore.status === PaymentStatus.COMPLETED) {
      return { kind: 'already_completed', payment: paymentBefore };
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: { status: true, paymentDueAt: true },
    });

    let reason: BookingNotConfirmableReason = 'not_payable';
    if (!booking) {
      await this.markNotCompleted(
        paymentId,
        PaymentStatus.FAILED,
        'Booking not found',
      );
      reason = 'not_payable';
    } else if (booking.status === BookingStatus.PENDING_PAYMENT) {
      // Still PENDING_PAYMENT means the hold had expired by the time payment
      // was verified. Expire both the booking and the payment.
      await this.prisma.booking.updateMany({
        where: {
          id: bookingId,
          status: BookingStatus.PENDING_PAYMENT,
          paymentDueAt: { lte: now },
        },
        data: { status: BookingStatus.EXPIRED },
      });
      await this.markNotCompleted(
        paymentId,
        PaymentStatus.EXPIRED,
        'Booking hold expired before payment completed',
      );
      reason = 'booking_expired';
    } else if (booking.status === BookingStatus.CANCELLED) {
      await this.markNotCompleted(
        paymentId,
        PaymentStatus.FAILED,
        'Booking was cancelled before payment completed',
      );
      reason = 'booking_cancelled';
    } else if (booking.status === BookingStatus.CONFIRMED) {
      await this.markNotCompleted(
        paymentId,
        PaymentStatus.FAILED,
        'Booking was already confirmed by another payment',
      );
      reason = 'already_confirmed';
    } else {
      await this.markNotCompleted(
        paymentId,
        PaymentStatus.FAILED,
        `Booking is no longer payable (status ${booking.status})`,
      );
      reason = 'not_payable';
    }

    const payment = await this.findByIdWithBooking(paymentId);
    if (!payment) {
      throw new Error(`Payment ${paymentId} disappeared during completion`);
    }
    return { kind: 'booking_not_confirmable', payment, reason };
  }

  /** Staff refund queue: payments with an explicit refund decision. */
  async listRefunds(
    status: RefundStatusFilter,
    pagination: PaginationParams,
  ): Promise<{ data: RefundQueueItem[]; total: number }> {
    const where: Prisma.PaymentWhereInput =
      status === 'ALL'
        ? { refundStatus: { not: RefundStatus.NONE } }
        : { refundStatus: status as RefundStatus };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        include: REFUND_QUEUE_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return { data, total };
  }

  /**
   * Atomically marks an eligible PENDING refund as manually refunded at the
   * payment gateway. Returns null when the row is missing or no longer
   * pending (idempotent guard against duplicate staff actions).
   */
  async completeRefund(
    id: string,
    actorId: string,
    now: Date,
    reference: string | null,
    note: string | null,
  ): Promise<RefundQueueItem | null> {
    const updated = await this.prisma.payment.updateMany({
      where: { id, refundStatus: RefundStatus.PENDING },
      data: {
        refundStatus: RefundStatus.REFUNDED,
        refundedAt: now,
        refundedById: actorId,
        refundReference: reference,
        refundNote: note,
      },
    });
    if (updated.count === 0) return null;
    return this.prisma.payment.findUniqueOrThrow({
      where: { id },
      include: REFUND_QUEUE_INCLUDE,
    });
  }
}
