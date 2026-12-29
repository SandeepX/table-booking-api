import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  BookingStatus,
  PaymentStatus,
  RefundStatus,
} from '../../generated/prisma/client';
import { nptWallClock } from '../../common/utils/npt-time';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BranchesService } from '../branches/branches.service';
import { ScheduleService } from '../schedule/schedule.service';
import { AnalyticsQueryDto } from './dto/analytics.dto';

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

export interface DailyAnalyticsPoint {
  date: string;
  bookings: number;
  completed: number;
  noShow: number;
  cancelled: number;
  revenuePaisa: number;
}

export interface AnalyticsSummary {
  branchId: string;
  from: string;
  to: string;
  totalBookings: number;
  confirmedBookings: number;
  completedBookings: number;
  cancelledBookings: number;
  expiredBookings: number;
  noShowBookings: number;
  noShowRate: number;
  occupancyRate: number;
  bookedTableMinutes: number;
  openTableMinutes: number;
  paidPaisa: number;
  refundedPaisa: number;
  netRevenuePaisa: number;
  averageRating: number | null;
  reviewCount: number;
  waitlistJoined: number;
  waitlistNotified: number;
  waitlistSeated: number;
  daily: DailyAnalyticsPoint[];
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
    private readonly schedule: ScheduleService,
  ) {}

  async summary(
    query: AnalyticsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<AnalyticsSummary> {
    // Staff always see only their home branch; naming another branch is rejected.
    const branchId = await this.branches.resolveAccessibleBranchId(
      actor,
      query.branchId,
    );
    const today = nptWallClock(new Date()).date;
    const to = query.to ?? today;
    const from =
      query.from ??
      this.addDays(to, -(29));

    const fromDate = this.parseDate(from, 'from');
    const toDate = this.parseDate(to, 'to');
    if (fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException('from must be on or before to', {
        errorCode: 'INVALID_DATE_RANGE',
      });
    }
    const days = Math.round((toDate.getTime() - fromDate.getTime()) / DAY_MS) + 1;
    if (days > MAX_RANGE_DAYS) {
      throw new BadRequestException(
        `Date range cannot be longer than ${MAX_RANGE_DAYS} days`,
        { errorCode: 'INVALID_DATE_RANGE' },
      );
    }

    const rangeStart = new Date(`${from}T00:00:00.000+05:45`);
    const rangeEnd = new Date(`${this.addDays(to, 1)}T00:00:00.000+05:45`);

    const [bookings, payments, refunds, tablesCount, reviews, waitlist] =
      await Promise.all([
        this.prisma.booking.findMany({
          where: {
            table: { branchId },
            startsAt: { gte: rangeStart, lt: rangeEnd },
          },
          select: {
            status: true,
            startsAt: true,
            endsAt: true,
            _count: { select: { joinedTables: true } },
          },
        }),
        this.prisma.payment.findMany({
          where: {
            status: PaymentStatus.COMPLETED,
            createdAt: { gte: rangeStart, lt: rangeEnd },
            booking: { table: { branchId } },
          },
          select: { amountPaisa: true, createdAt: true },
        }),
        this.prisma.payment.findMany({
          where: {
            refundStatus: RefundStatus.REFUNDED,
            refundedAt: { gte: rangeStart, lt: rangeEnd },
            booking: { table: { branchId } },
          },
          select: { refundAmountPaisa: true, refundedAt: true },
        }),
        this.prisma.table.count({ where: { branchId, isActive: true } }),
        this.prisma.review.aggregate({
          where: {
            createdAt: { gte: rangeStart, lt: rangeEnd },
            booking: { table: { branchId } },
          },
          _avg: { rating: true },
          _count: { _all: true },
        }),
        this.prisma.waitlistEntry.findMany({
          where: {
            branchId,
            createdAt: { gte: rangeStart, lt: rangeEnd },
          },
          select: { status: true },
        }),
      ]);

    const counts = new Map<BookingStatus, number>();
    for (const booking of bookings) {
      counts.set(booking.status, (counts.get(booking.status) ?? 0) + 1);
    }
    const completed = counts.get(BookingStatus.COMPLETED) ?? 0;
    const noShow = counts.get(BookingStatus.NO_SHOW) ?? 0;
    const cancelled = counts.get(BookingStatus.CANCELLED) ?? 0;
    const expired = counts.get(BookingStatus.EXPIRED) ?? 0;
    const noShowRate =
      completed + noShow > 0 ? noShow / (completed + noShow) : 0;

    // Occupancy: booked table-minutes (each joined table counts) / open
    // table-minutes (active tables x daily opening minutes).
    let bookedTableMinutes = 0;
    for (const booking of bookings) {
      if (
        booking.status !== BookingStatus.CONFIRMED &&
        booking.status !== BookingStatus.COMPLETED &&
        booking.status !== BookingStatus.NO_SHOW
      ) {
        continue;
      }
      const start = Math.max(booking.startsAt.getTime(), rangeStart.getTime());
      const end = Math.min(booking.endsAt.getTime(), rangeEnd.getTime());
      if (end <= start) continue;
      const minutes = (end - start) / 60_000;
      bookedTableMinutes += minutes * (1 + booking._count.joinedTables);
    }

    let openMinutesPerTable = 0;
    for (let index = 0; index < days; index += 1) {
      const date = this.addDays(from, index);
      const window = await this.schedule.getDayWindowForBranch(date, branchId);
      if (!window.isClosed && window.openMinute !== null && window.closeMinute !== null) {
        openMinutesPerTable += window.closeMinute - window.openMinute;
      }
    }
    const openTableMinutes = openMinutesPerTable * tablesCount;
    const occupancyRate =
      openTableMinutes > 0
        ? Math.round((bookedTableMinutes / openTableMinutes) * 10_000) / 10_000
        : 0;

    const paidPaisa = payments.reduce((sum, payment) => sum + payment.amountPaisa, 0);
    const refundedPaisa = refunds.reduce(
      (sum, payment) => sum + (payment.refundAmountPaisa ?? 0),
      0,
    );

    const waitlistJoined = waitlist.length;
    const waitlistNotified = waitlist.filter(
      (entry) => entry.status === 'NOTIFIED',
    ).length;
    const waitlistSeated = waitlist.filter(
      (entry) => entry.status === 'SEATED',
    ).length;

    return {
      branchId,
      from,
      to,
      totalBookings: bookings.length,
      confirmedBookings: counts.get(BookingStatus.CONFIRMED) ?? 0,
      completedBookings: completed,
      cancelledBookings: cancelled,
      expiredBookings: expired,
      noShowBookings: noShow,
      noShowRate: Math.round(noShowRate * 10_000) / 10_000,
      occupancyRate,
      bookedTableMinutes: Math.round(bookedTableMinutes),
      openTableMinutes: Math.round(openTableMinutes),
      paidPaisa,
      refundedPaisa,
      netRevenuePaisa: paidPaisa - refundedPaisa,
      averageRating:
        reviews._avg.rating === null
          ? null
          : Math.round(reviews._avg.rating * 10) / 10,
      reviewCount: reviews._count._all,
      waitlistJoined,
      waitlistNotified,
      waitlistSeated,
      daily: this.buildDaily({ from, days, bookings, payments }),
    };
  }

  private buildDaily(params: {
    from: string;
    days: number;
    bookings: Array<{
      status: BookingStatus;
      startsAt: Date;
      endsAt: Date;
      _count: { joinedTables: number };
    }>;
    payments: Array<{ amountPaisa: number; createdAt: Date }>;
  }): DailyAnalyticsPoint[] {
    const byDate = new Map<string, DailyAnalyticsPoint>();
    for (let index = 0; index < params.days; index += 1) {
      const date = this.addDays(params.from, index);
      byDate.set(date, {
        date,
        bookings: 0,
        completed: 0,
        noShow: 0,
        cancelled: 0,
        revenuePaisa: 0,
      });
    }
    for (const booking of params.bookings) {
      const point = byDate.get(nptWallClock(booking.startsAt).date);
      if (!point) continue;
      point.bookings += 1;
      if (booking.status === BookingStatus.COMPLETED) point.completed += 1;
      if (booking.status === BookingStatus.NO_SHOW) point.noShow += 1;
      if (booking.status === BookingStatus.CANCELLED) point.cancelled += 1;
    }
    for (const payment of params.payments) {
      const point = byDate.get(nptWallClock(payment.createdAt).date);
      if (!point) continue;
      point.revenuePaisa += payment.amountPaisa;
    }
    return Array.from(byDate.values());
  }

  private parseDate(value: string, field: string): Date {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException(`${field} must be a real calendar date`, {
        errorCode: 'INVALID_DATE',
      });
    }
    return parsed;
  }

  private addDays(date: string, days: number): string {
    const time = Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS;
    return new Date(time).toISOString().slice(0, 10);
  }
}
