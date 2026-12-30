import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BOOKING_INCLUDE,
  BookingWithRelations,
} from '../../common/prisma/booking-include';
import {
  BookingStatus,
  PaymentStatus,
  RefundStatus,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class NoShowService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NoShowService.name);
  private readonly graceMinutes: number;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    this.graceMinutes = config.get<number>('NO_SHOW_GRACE_MINUTES', 30);
    this.intervalMs = config.get<number>('NO_SHOW_SWEEP_INTERVAL_MS', 60_000);
  }

  onModuleInit(): void {
    // Tests call sweepNoShows() directly so timers do not keep Jest alive.
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.sweepNoShows().catch((error) => {
        this.logger.error(
          `No-show sweep failed: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Marks CONFIRMED bookings as NO_SHOW when the guest has not checked in by
   * startsAt + NO_SHOW_GRACE_MINUTES. Keeps paid deposits (forfeits them),
   * marks completed payments NOT_ELIGIBLE for refund, and increments the
   * customer's no-show counter so repeat no-shows can be flagged.
   */
  async sweepNoShows(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.graceMinutes * 60_000);
    const candidates = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.CONFIRMED,
        checkedInAt: null,
        startsAt: { lte: cutoff },
      },
      select: { id: true },
    });
    let count = 0;
    for (const candidate of candidates) {
      const updated = await this.markNoShow(candidate.id, {
        now,
        requireUnchecked: true,
        auto: true,
      });
      if (updated) count += 1;
    }
    return count;
  }

  /**
   * Atomically transitions a CONFIRMED booking to NO_SHOW. Returns null when
   * the booking is not in a valid state (checked in, already changed, etc.).
   */
  async markNoShow(
    id: string,
    opts: {
      now: Date;
      actorId?: string | null;
      requireUnchecked: boolean;
      auto: boolean;
    },
  ): Promise<BookingWithRelations | null> {
    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.booking.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          checkedInAt: true,
          customerId: true,
          depositAmountPaisa: true,
          startsAt: true,
          table: { select: { branchId: true } },
        },
      });
      if (
        !current ||
        current.status !== BookingStatus.CONFIRMED ||
        (opts.requireUnchecked && current.checkedInAt)
      ) {
        return null;
      }
      const depositForfeited = current.depositAmountPaisa > 0;
      const updated = await tx.booking.updateMany({
        where: {
          id,
          status: BookingStatus.CONFIRMED,
          ...(opts.requireUnchecked ? { checkedInAt: null } : {}),
        },
        data: {
          status: BookingStatus.NO_SHOW,
          noShowAt: opts.now,
          ...(depositForfeited ? { depositForfeitedAt: opts.now } : {}),
        },
      });
      if (updated.count === 0) return null;

      if (depositForfeited) {
        await tx.payment.updateMany({
          where: { bookingId: id, status: PaymentStatus.COMPLETED },
          data: {
            refundStatus: RefundStatus.NOT_ELIGIBLE,
            refundAmountPaisa: 0,
            forfeitedAt: opts.now,
          },
        });
      }
      if (current.customerId) {
        await tx.user.update({
          where: { id: current.customerId },
          data: { noShowCount: { increment: 1 } },
        });
      }
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id },
        include: BOOKING_INCLUDE,
      });
      return {
        booking,
        branchId: current.table.branchId,
        depositForfeitedPaisa: depositForfeited
          ? current.depositAmountPaisa
          : 0,
      };
    });
    if (!result) return null;

    await this.audit.record({
      actorId: opts.actorId ?? null,
      action: 'BOOKING_NO_SHOW',
      entityType: 'BOOKING',
      entityId: id,
      bookingId: id,
      branchId: result.branchId,
      metadata: {
        auto: opts.auto,
        startsAt: result.booking.startsAt.toISOString(),
        depositForfeitedPaisa: result.depositForfeitedPaisa,
      },
    });
    try {
      await this.notifications.cancelBookingReminder(id);
    } catch {
      // Reminder cleanup is best effort.
    }
    return result.booking;
  }
}
