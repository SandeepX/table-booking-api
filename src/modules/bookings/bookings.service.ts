import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { nptWallClock } from '../../common/utils/npt-time';
import { AuditService } from '../audit/audit.service';
import { PromotionsService } from '../promotions/promotions.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NoShowService } from './no-show.service';
import { CheckInByCodeDto } from './dto/check-in-code.dto';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  buildPaginatedResult,
  getPaginationParams,
  PaginatedResult,
} from '../../common/dto/pagination-query.dto';
import { isExclusionConstraintError } from '../../common/utils/database-errors';
import {
  BookingSource,
  BookingStatus,
  Role,
  Table,
} from '../../generated/prisma/client';
import { BranchesService } from '../branches/branches.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScheduleService } from '../schedule/schedule.service';
import { UsersRepository } from '../users/users.repository';
import { TablesRepository } from '../tables/tables.repository';
import { TablesService } from '../tables/tables.service';
import { WaitlistService } from '../waitlist/waitlist.service';
import {
  BookingWithRelations,
  BookingsRepository,
} from './bookings.repository';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { CreateManualBookingDto } from './dto/create-manual-booking.dto';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto';
import { MarkArrivalDto } from './dto/mark-arrival.dto';
import { RescheduleBookingDto } from './dto/reschedule-booking.dto';
import { UpdateBookingStatusDto } from './dto/update-booking-status.dto';
import { DayViewResponseDto, DayWindowDto } from './dto/day-view.dto';

const MIN_BOOKING_MINUTES = 30;

function generateCheckInCode(): string {
  return `AG-${randomBytes(6).toString('hex').toUpperCase()}`;
}

export function normalizeCheckInCode(raw: string): string {
  const trimmed = raw.trim();
  const withoutPrefix = trimmed.toUpperCase().startsWith('AANGAN:')
    ? trimmed.slice('AANGAN:'.length)
    : trimmed;
  return withoutPrefix.trim().toUpperCase();
}

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);
  private readonly depositPerSeatPaisa: number;
  private readonly holdMinutes: number;
  private readonly maxDurationMinutes: number;
  private readonly maxAdvanceDays: number;
  private readonly refundCutoffHours: number;

  constructor(
    private readonly bookings: BookingsRepository,
    private readonly tables: TablesRepository,
    private readonly tablesService: TablesService,
    private readonly branches: BranchesService,
    private readonly schedule: ScheduleService,
    private readonly notifications: NotificationsService,
    private readonly waitlist: WaitlistService,
    private readonly users: UsersRepository,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly promotions: PromotionsService,
    private readonly noShows: NoShowService,
    config: ConfigService,
  ) {
    this.depositPerSeatPaisa = config.get<number>(
      'DEPOSIT_PER_SEAT_PAISA',
      50_000,
    );
    this.holdMinutes = config.get<number>('BOOKING_HOLD_MINUTES', 15);
    this.maxDurationMinutes = config.get<number>(
      'MAX_BOOKING_DURATION_MINUTES',
      240,
    );
    this.maxAdvanceDays = config.get<number>('MAX_ADVANCE_BOOKING_DAYS', 60);
    this.refundCutoffHours = config.get<number>('REFUND_CUTOFF_HOURS', 24);
  }

  /**
   * Creates a PENDING_PAYMENT booking for the authenticated user:
   * - deposit and paymentDueAt are computed server-side (never trusted from client)
   * - the table must exist, be active and fit the party
   * - the slot must be within opening hours and not on a closed holiday
   * - overlapping PENDING_PAYMENT/CONFIRMED bookings are rejected by the DB
   *   exclusion constraint (booking_no_overlap) -> 409 BOOKING_CONFLICT
   * - expired holds on the table are swept first in the same transaction
   */
  async create(
    dto: CreateBookingDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    const now = new Date();
    this.assertBookingWindow(startsAt, endsAt, now);
    const { tableId, extraTableIds, branchId } = await this.resolveTables({
      tableId: dto.tableId,
      branchId: dto.branchId,
      startsAt,
      endsAt,
      partySize: dto.partySize,
      now,
    });
    await this.schedule.assertOpenForBookingInBranch(
      startsAt,
      endsAt,
      branchId,
    );

    const quote = await this.promotions.quoteForBooking({
      branchId,
      startsAt,
      partySize: dto.partySize,
      promoCode: dto.promoCode,
      now,
    });
    const depositAmountPaisa = quote.depositAmountPaisa;
    const paymentDueAt = new Date(now.getTime() + this.holdMinutes * 60_000);

    let booking: BookingWithRelations;
    try {
      booking = await this.bookings.createBooking({
        customerId: actor.id,
        source: BookingSource.ONLINE,
        guestName: null,
        guestPhone: null,
        guestEmail: null,
        tableId,
        extraTableIds,
        startsAt,
        endsAt,
        partySize: dto.partySize,
        status: BookingStatus.PENDING_PAYMENT,
        depositAmountPaisa,
        paymentDueAt,
        notes: dto.notes ?? null,
        checkInCode: generateCheckInCode(),
        language: dto.language ?? 'en',
        promoCodeId: quote.promo?.id ?? null,
        discountAmountPaisa: quote.discountAmountPaisa,
        specialEventId: quote.event?.id ?? null,
        now,
      });
    } catch (error) {
      if (isExclusionConstraintError(error)) {
        throw new ConflictException(
          'The selected table is not available for that time slot',
          { errorCode: 'BOOKING_CONFLICT' },
        );
      }
      throw error;
    }
    this.realtime.publish({
      type: 'booking.created',
      branchId,
      date: nptWallClock(booking.startsAt).date,
      bookingId: booking.id,
      tableId: booking.tableId,
    });
    return booking;
  }

  /**
   * Creates a CONFIRMED walk-in or phone booking for a guest without an
   * account and without an online deposit (staff/admin only).
   */
  async createManual(
    dto: CreateManualBookingDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    const now = new Date();
    this.assertBookingWindow(startsAt, endsAt, now);
    // Staff may not create bookings for another branch, even via tableId.
    this.branches.assertStaffBranch(actor, dto.branchId);
    const { tableId, extraTableIds, branchId } = await this.resolveTables({
      tableId: dto.tableId,
      branchId: dto.branchId,
      startsAt,
      endsAt,
      partySize: dto.partySize,
      now,
    });
    this.branches.assertStaffBranch(actor, branchId);
    await this.schedule.assertOpenForBookingInBranch(
      startsAt,
      endsAt,
      branchId,
    );

    if (dto.customerId) {
      const customer = await this.users.findById(dto.customerId);
      if (!customer || !customer.isActive) {
        throw new NotFoundException('Customer not found', {
          errorCode: 'USER_NOT_FOUND',
        });
      }
    }

    let booking: BookingWithRelations;
    try {
      booking = await this.bookings.createBooking({
        customerId: dto.customerId ?? null,
        source:
          dto.source === 'WALK_IN' ? BookingSource.WALK_IN : BookingSource.PHONE,
        guestName: dto.guestName,
        guestPhone: dto.guestPhone ?? null,
        guestEmail: dto.guestEmail ?? null,
        tableId,
        extraTableIds,
        startsAt,
        endsAt,
        partySize: dto.partySize,
        status: BookingStatus.CONFIRMED,
        depositAmountPaisa: 0,
        paymentDueAt: null,
        notes: dto.notes ?? null,
        checkInCode: generateCheckInCode(),
        language: dto.language ?? 'en',
        promoCodeId: null,
        discountAmountPaisa: 0,
        specialEventId: null,
        now,
      });
    } catch (error) {
      if (isExclusionConstraintError(error)) {
        throw new ConflictException(
          'The selected table is not available for that time slot',
          { errorCode: 'BOOKING_CONFLICT' },
        );
      }
      throw error;
    }

    this.realtime.publish({
      type: 'booking.created',
      branchId,
      date: nptWallClock(booking.startsAt).date,
      bookingId: booking.id,
      tableId: booking.tableId,
    });
    await this.safeEnqueue(async () => {
      await this.notifications.enqueueBookingConfirmation(booking.id);
      await this.notifications.enqueueBookingReminder(
        booking.id,
        booking.startsAt,
      );
    });
    return booking;
  }

  /** Changes time, table, party size and/or notes without cancelling. */
  async reschedule(
    id: string,
    dto: RescheduleBookingDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const now = new Date();
    await this.bookings.sweepExpiredHolds(now);

    const booking = await this.bookings.findByIdWithRelations(id);
    if (!booking) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    this.assertBookingAccess(booking, actor);
    if (
      booking.status !== BookingStatus.PENDING_PAYMENT &&
      booking.status !== BookingStatus.CONFIRMED
    ) {
      throw new ConflictException(
        `Bookings in status ${booking.status} cannot be rescheduled`,
        { errorCode: 'BOOKING_NOT_RESCHEDULABLE' },
      );
    }
    if (booking.startsAt.getTime() <= now.getTime()) {
      throw new ConflictException(
        'This booking has already started and can no longer be rescheduled',
        { errorCode: 'BOOKING_ALREADY_STARTED' },
      );
    }

    const originalDurationMs = booking.endsAt.getTime() - booking.startsAt.getTime();
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : booking.startsAt;
    const endsAt = dto.endsAt
      ? new Date(dto.endsAt)
      : dto.startsAt
        ? new Date(startsAt.getTime() + originalDurationMs)
        : booking.endsAt;
    const currentExtraIds = booking.joinedTables.map((row) => row.table.id);
    const currentCapacity =
      booking.table.capacity +
      booking.joinedTables.reduce((sum, row) => sum + row.table.capacity, 0);
    const partySize = dto.partySize ?? booking.partySize;
    const notes = dto.notes !== undefined ? dto.notes : booking.notes;
    const primaryTable = await this.tables.findById(booking.tableId);
    if (!primaryTable) {
      throw new NotFoundException('Table not found', {
        errorCode: 'TABLE_NOT_FOUND',
      });
    }
    let tableId = booking.tableId;
    let extraTableIds = currentExtraIds;
    if (dto.tableId !== undefined) {
      tableId = dto.tableId;
      extraTableIds = dto.tableId === booking.tableId ? currentExtraIds : [];
      const table = await this.assertTableFits(tableId, partySize);
      extraTableIds = extraTableIds.filter((id) => {
        return id !== tableId;
      });
      void table;
    } else if (partySize <= currentCapacity) {
      // Existing tables can still hold the party.
      await this.assertTableFits(tableId, partySize);
    } else {
      // Party grew beyond the current tables: auto-assign again.
      const assignment = await this.tablesService.findAssignmentInBranch({
        branchId: primaryTable.branchId,
        startsAt,
        endsAt,
        partySize,
        now,
      });
      if (!assignment || assignment.length === 0) {
        throw new ConflictException(
          'No table is available for that time slot',
          { errorCode: 'NO_TABLE_AVAILABLE' },
        );
      }
      tableId = assignment[0].id;
      extraTableIds = assignment.slice(1).map((table) => table.id);
    }

    const unchanged =
      tableId === booking.tableId &&
      extraTableIds.length === currentExtraIds.length &&
      extraTableIds.every((id) => currentExtraIds.includes(id)) &&
      startsAt.getTime() === booking.startsAt.getTime() &&
      endsAt.getTime() === booking.endsAt.getTime() &&
      partySize === booking.partySize &&
      notes === booking.notes;
    if (unchanged) return booking;

    this.assertBookingWindow(startsAt, endsAt, now);
    await this.schedule.assertOpenForBookingInBranch(
      startsAt,
      endsAt,
      primaryTable.branchId,
    );

    // Unpaid holds recompute their deposit; confirmed paid bookings keep their
    // original recorded deposit so payment/refund amounts stay consistent.
    const depositChanged =
      booking.status === BookingStatus.PENDING_PAYMENT &&
      partySize !== booking.partySize;
    const depositAmountPaisa = depositChanged
      ? partySize * this.depositPerSeatPaisa
      : booking.depositAmountPaisa;

    let updated: BookingWithRelations | null;
    try {
      updated = await this.bookings.reschedule({
        id,
        tableId,
        extraTableIds,
        startsAt,
        endsAt,
        partySize,
        depositAmountPaisa,
        notes,
        cancelInitiatedPayments: depositChanged,
        now,
      });
    } catch (error) {
      if (isExclusionConstraintError(error)) {
        throw new ConflictException(
          'The selected table is not available for that time slot',
          { errorCode: 'BOOKING_CONFLICT' },
        );
      }
      throw error;
    }
    if (!updated) {
      throw new ConflictException(
        'Booking could not be rescheduled in its current state',
        { errorCode: 'BOOKING_NOT_RESCHEDULABLE' },
      );
    }

    if (updated.status === BookingStatus.CONFIRMED) {
      await this.safeEnqueue(async () => {
        await this.notifications.enqueueBookingReschedule(id);
        await this.notifications.enqueueBookingReminder(id, updated!.startsAt);
      });
    }
    await this.audit.record({
      actorId: actor.id,
      action: 'BOOKING_RESCHEDULED',
      entityType: 'BOOKING',
      entityId: id,
      bookingId: id,
      branchId: updated.table.branchId,
      metadata: {
        previous: {
          startsAt: booking.startsAt.toISOString(),
          endsAt: booking.endsAt.toISOString(),
          partySize: booking.partySize,
          tableId: booking.tableId,
          tableName: booking.table.name,
        },
        next: {
          startsAt: updated.startsAt.toISOString(),
          endsAt: updated.endsAt.toISOString(),
          partySize: updated.partySize,
          tableId: updated.tableId,
          tableName: updated.table.name,
        },
      },
    });
    this.realtime.publish({
      type: 'booking.updated',
      branchId: updated.table.branchId,
      date: nptWallClock(updated.startsAt).date,
      bookingId: id,
      tableId: updated.tableId,
    });
    return updated;
  }

  /**
   * Staff day timeline: operating window for the NPT date plus each active
   * table with its bookings for that day (including check-in/seated state).
   */
  async dayView(
    date: string,
    branchId: string | undefined,
    actor: AuthenticatedUser,
  ): Promise<DayViewResponseDto> {
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== date
    ) {
      throw new BadRequestException('date must be a real calendar date', {
        errorCode: 'INVALID_DATE',
      });
    }
    const resolvedBranchId = await this.branches.resolveAccessibleBranchId(
      actor,
      branchId,
    );
    await this.bookings.sweepExpiredHolds(new Date());
    const [window, tables, dayBookings] = await Promise.all([
      this.schedule.getDayWindowForBranch(date, resolvedBranchId),
      this.tables.listActive(resolvedBranchId),
      this.bookings.listForDay(date, resolvedBranchId),
    ]);
    const byTable = new Map<string, BookingWithRelations[]>();
    for (const booking of dayBookings) {
      const list = byTable.get(booking.tableId) ?? [];
      list.push(booking);
      byTable.set(booking.tableId, list);
    }
    return {
      date,
      branchId: resolvedBranchId,
      timezone: 'Asia/Kathmandu',
      window: window as DayWindowDto,
      tables: tables.map((table) => ({
        id: table.id,
        name: table.name,
        capacity: table.capacity,
        area: table.area,
        bookings: byTable.get(table.id) ?? [],
      })),
    };
  }

  async list(
    query: ListBookingsQueryDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedResult<BookingWithRelations>> {
    await this.bookings.sweepExpiredHolds(new Date());

    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'from must be before or equal to to',
        { errorCode: 'INVALID_DATE_RANGE' },
      );
    }

    const { page, limit, skip, take } = getPaginationParams(query);
    // Customers only ever see their own bookings, regardless of customerId.
    const customerId =
      actor.role === Role.CUSTOMER ? actor.id : query.customerId;
    // Staff only ever see their own branch, regardless of branchId filter.
    let branchId = query.branchId;
    if (actor.role === Role.STAFF) {
      this.branches.assertStaffBranch(actor, query.branchId);
      branchId = actor.branchId ?? undefined;
    }
    const { bookings, total } = await this.bookings.list({
      skip,
      take,
      customerId,
      branchId,
      tableId: query.tableId,
      status: query.status,
      source: query.source,
      date: query.date,
      from,
      to,
    });
    return buildPaginatedResult(bookings, total, page, limit);
  }

  async getById(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    await this.bookings.sweepExpiredHolds(new Date());
    const booking = await this.bookings.findByIdWithRelations(id);
    if (!booking) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    this.assertBookingAccess(booking, actor);
    return booking;
  }

  async cancel(
    id: string,
    dto: CancelBookingDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const now = new Date();
    await this.bookings.sweepExpiredHolds(now);

    const booking = await this.bookings.findByIdWithRelations(id);
    if (!booking) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    this.assertBookingAccess(booking, actor);

    // Cancelling an already cancelled booking is idempotent.
    if (booking.status === BookingStatus.CANCELLED) return booking;

    if (
      booking.status !== BookingStatus.PENDING_PAYMENT &&
      booking.status !== BookingStatus.CONFIRMED
    ) {
      throw new ConflictException(
        `Bookings in status ${booking.status} cannot be cancelled`,
        { errorCode: 'BOOKING_NOT_CANCELLABLE' },
      );
    }

    // Customers cannot cancel online once the reservation has started;
    // staff/admin still can (e.g. to correct a mistaken no-show/check-in).
    if (
      actor.role === Role.CUSTOMER &&
      booking.startsAt.getTime() <= now.getTime()
    ) {
      throw new ConflictException(
        'This booking has already started and can no longer be cancelled online',
        { errorCode: 'BOOKING_ALREADY_STARTED' },
      );
    }

    const wasConfirmed = booking.status === BookingStatus.CONFIRMED;
    const freedPrimary = await this.tables.findById(booking.tableId);
    const freedCapacity =
      (freedPrimary?.capacity ?? 0) +
      booking.joinedTables.reduce((sum, row) => sum + row.table.capacity, 0);
    const freedBranchId = freedPrimary?.branchId;
    const cancelled = await this.bookings.cancelBooking(
      id,
      actor.id,
      dto?.reason ?? null,
      now,
      this.refundCutoffHours,
    );
    if (!cancelled) {
      const latest = await this.bookings.findByIdWithRelations(id);
      if (latest?.status === BookingStatus.CANCELLED) return latest;
      throw new ConflictException(
        'Booking could not be cancelled in its current state',
        { errorCode: 'BOOKING_NOT_CANCELLABLE' },
      );
    }
    if (wasConfirmed) {
      await this.safeEnqueue(() =>
        this.notifications.enqueueBookingCancellation(id),
      );
    }
    if (freedBranchId) {
      try {
        await this.waitlist.notifyForFreedSlot({
          branchId: freedBranchId,
          startsAt: cancelled.startsAt,
          endsAt: cancelled.endsAt,
          capacity: freedCapacity,
        });
      } catch (error) {
        this.logger.error(
          `Failed to notify waitlist after cancelling ${id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    await this.audit.record({
      actorId: actor.id,
      action: 'BOOKING_CANCELLED',
      entityType: 'BOOKING',
      entityId: id,
      bookingId: id,
      branchId: cancelled.table.branchId,
      metadata: {
        previousStatus: booking.status,
        startsAt: booking.startsAt.toISOString(),
        endsAt: booking.endsAt.toISOString(),
        partySize: booking.partySize,
        tableId: booking.tableId,
        tableName: booking.table.name,
        reason: dto?.reason ?? null,
        refundStatuses: cancelled.payments.map((payment) => ({
          paymentId: payment.id,
          refundStatus: payment.refundStatus,
          refundAmountPaisa: payment.refundAmountPaisa,
        })),
      },
    });
    this.realtime.publish({
      type: 'booking.cancelled',
      branchId: cancelled.table.branchId,
      date: nptWallClock(cancelled.startsAt).date,
      bookingId: id,
      tableId: cancelled.tableId,
    });
    return cancelled;
  }

  /** Staff/admin terminal transitions for a started CONFIRMED booking. */
  async updateStatus(
    id: string,
    dto: UpdateBookingStatusDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const now = new Date();
    await this.bookings.sweepExpiredHolds(now);

    const booking = await this.bookings.findByIdWithRelations(id);
    if (!booking) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    this.assertBookingAccess(booking, actor);
    if (booking.status === dto.status) return booking; // idempotent
    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException(
        `Cannot transition booking from ${booking.status} to ${dto.status}`,
        { errorCode: 'INVALID_STATUS_TRANSITION' },
      );
    }
    if (booking.startsAt.getTime() > now.getTime()) {
      throw new ConflictException(
        'Cannot mark a booking as completed or no-show before it starts',
        { errorCode: 'BOOKING_NOT_STARTED' },
      );
    }

    let updated: BookingWithRelations | null;
    if (dto.status === 'NO_SHOW') {
      updated = await this.noShows.markNoShow(id, {
        now,
        actorId: actor.id,
        requireUnchecked: false,
        auto: false,
      });
    } else {
      updated = await this.bookings.updateStatus(
        id,
        BookingStatus.COMPLETED,
        now,
        now,
      );
    }
    if (!updated) {
      // Lost a race with a cancellation or a different status transition.
      const latest = await this.bookings.findByIdWithRelations(id);
      if (latest?.status === dto.status) return latest;
      throw new ConflictException(
        `Cannot transition booking from ${latest?.status ?? 'unknown'} to ${dto.status}`,
        { errorCode: 'INVALID_STATUS_TRANSITION' },
      );
    }
    await this.safeEnqueue(() =>
      this.notifications.cancelBookingReminder(id),
    );
    this.realtime.publish({
      type: 'booking.updated',
      branchId: updated.table.branchId,
      date: nptWallClock(updated.startsAt).date,
      bookingId: id,
      tableId: updated.tableId,
    });
    return updated;
  }

  /** Staff/admin arrival tracking: checked in, then seated. */
  async markArrival(
    id: string,
    dto: MarkArrivalDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const existing = await this.bookings.findByIdWithRelations(id);
    if (!existing) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    this.assertBookingAccess(existing, actor);
    const updated = await this.bookings.markArrival(id, dto.state, new Date());
    if (!updated) {
      const latest = await this.bookings.findByIdWithRelations(id);
      if (!latest) {
        throw new NotFoundException('Booking not found', {
          errorCode: 'BOOKING_NOT_FOUND',
        });
      }
      throw new ConflictException(
        `Cannot check in a booking in status ${latest.status}`,
        { errorCode: 'INVALID_STATUS_TRANSITION' },
      );
    }
    this.realtime.publish({
      type: 'booking.updated',
      branchId: updated.table.branchId,
      date: nptWallClock(updated.startsAt).date,
      bookingId: id,
      tableId: updated.tableId,
    });
    return updated;
  }

  /** Staff/admin QR check-in: looks up the code from the confirmation email and checks the guest in. */
  async checkInByCode(
    dto: CheckInByCodeDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const code = normalizeCheckInCode(dto.code);
    if (!code) {
      throw new BadRequestException('Check-in code is required', {
        errorCode: 'INVALID_CHECKIN_CODE',
      });
    }
    const booking = await this.bookings.findByCheckInCode(code);
    if (!booking) {
      throw new NotFoundException('No booking matches this check-in code', {
        errorCode: 'CHECKIN_CODE_NOT_FOUND',
      });
    }
    this.assertBookingAccess(booking, actor);
    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException(
        `Cannot check in a booking in status ${booking.status}`,
        { errorCode: 'INVALID_STATUS_TRANSITION' },
      );
    }
    if (booking.checkedInAt) return booking;
    const updated = await this.bookings.markArrival(
      booking.id,
      'CHECK_IN',
      new Date(),
    );
    if (!updated) {
      throw new ConflictException('Booking could not be checked in', {
        errorCode: 'INVALID_STATUS_TRANSITION',
      });
    }
    this.realtime.publish({
      type: 'booking.updated',
      branchId: updated.table.branchId,
      date: nptWallClock(updated.startsAt).date,
      bookingId: updated.id,
      tableId: updated.tableId,
    });
    return updated;
  }

  /**
   * Customers see only their own bookings. Staff see only bookings at their
   * home branch; a booking at another branch is reported as not found.
   */
  private assertBookingAccess(
    booking: BookingWithRelations,
    actor: AuthenticatedUser,
  ): void {
    if (actor.role === Role.CUSTOMER && booking.customerId !== actor.id) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    if (actor.role === Role.STAFF) {
      if (!actor.branchId) {
        throw new ForbiddenException(
          'Staff account is not assigned to a branch',
          { errorCode: 'STAFF_NO_BRANCH' },
        );
      }
      if (booking.table.branchId !== actor.branchId) {
        throw new NotFoundException('Booking not found', {
          errorCode: 'BOOKING_NOT_FOUND',
        });
      }
    }
  }

  private async assertTableFits(
    tableId: string,
    partySize: number,
  ): Promise<Table> {
    const table = await this.tables.findById(tableId);
    if (!table) {
      throw new NotFoundException('Table not found', {
        errorCode: 'TABLE_NOT_FOUND',
      });
    }
    if (!table.isActive) {
      throw new ConflictException('Table is not available for booking', {
        errorCode: 'TABLE_INACTIVE',
      });
    }
    if (partySize > table.capacity) {
      throw new BadRequestException(
        `partySize exceeds table capacity (${table.capacity})`,
        { errorCode: 'PARTY_TOO_LARGE' },
      );
    }
    return table;
  }

  /**
   * Resolves the table(s) for a booking. Keeps an explicit table as-is;
   * otherwise auto-assigns one table, or joined tables for a large party.
   */
  private async resolveTables(params: {
    tableId?: string;
    branchId?: string;
    startsAt: Date;
    endsAt: Date;
    partySize: number;
    now: Date;
  }): Promise<{
    tableId: string;
    extraTableIds: string[];
    branchId: string;
  }> {
    if (params.tableId) {
      const table = await this.assertTableFits(
        params.tableId,
        params.partySize,
      );
      return {
        tableId: table.id,
        extraTableIds: [],
        branchId: table.branchId,
      };
    }
    const branchId = await this.branches.resolveBranchId(params.branchId);
    const assignment = await this.tablesService.findAssignmentInBranch({
      branchId,
      startsAt: params.startsAt,
      endsAt: params.endsAt,
      partySize: params.partySize,
      now: params.now,
    });
    if (!assignment || assignment.length === 0) {
      throw new ConflictException(
        'No table is available for that time slot',
        { errorCode: 'NO_TABLE_AVAILABLE' },
      );
    }
    return {
      tableId: assignment[0].id,
      extraTableIds: assignment.slice(1).map((table) => table.id),
      branchId,
    };
  }

  private assertBookingWindow(startsAt: Date, endsAt: Date, now: Date): void {
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new BadRequestException('startsAt and endsAt must be valid dates', {
        errorCode: 'INVALID_TIME_WINDOW',
      });
    }
    if (startsAt.getTime() <= now.getTime()) {
      throw new BadRequestException('startsAt must be in the future', {
        errorCode: 'INVALID_TIME_WINDOW',
      });
    }
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new BadRequestException('endsAt must be after startsAt', {
        errorCode: 'INVALID_TIME_WINDOW',
      });
    }

    const durationMinutes = (endsAt.getTime() - startsAt.getTime()) / 60_000;
    if (
      durationMinutes < MIN_BOOKING_MINUTES ||
      durationMinutes > this.maxDurationMinutes
    ) {
      throw new BadRequestException(
        `Booking duration must be between ${MIN_BOOKING_MINUTES} and ${this.maxDurationMinutes} minutes`,
        { errorCode: 'INVALID_TIME_WINDOW' },
      );
    }

    const maxAdvance =
      now.getTime() + this.maxAdvanceDays * 24 * 60 * 60 * 1000;
    if (startsAt.getTime() > maxAdvance) {
      throw new BadRequestException(
        `startsAt cannot be more than ${this.maxAdvanceDays} days in the future`,
        { errorCode: 'BOOKING_TOO_FAR_IN_ADVANCE' },
      );
    }
  }

  /** Notification failures must never roll back a committed booking change. */
  private async safeEnqueue(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      this.logger.error(
        `Failed to enqueue booking notification: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
