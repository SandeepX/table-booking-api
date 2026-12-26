import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  buildPaginatedResult,
  getPaginationParams,
  PaginatedResult,
} from '../../common/dto/pagination-query.dto';
import { isExclusionConstraintError } from '../../common/utils/database-errors';
import { BookingStatus, Role } from '../../generated/prisma/client';
import { TablesRepository } from '../tables/tables.repository';
import {
  BookingWithRelations,
  BookingsRepository,
} from './bookings.repository';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto';
import { UpdateBookingStatusDto } from './dto/update-booking-status.dto';

const MIN_BOOKING_MINUTES = 30;

@Injectable()
export class BookingsService {
  private readonly depositPerSeatPaisa: number;
  private readonly holdMinutes: number;
  private readonly maxDurationMinutes: number;
  private readonly maxAdvanceDays: number;

  constructor(
    private readonly bookings: BookingsRepository,
    private readonly tables: TablesRepository,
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
  }

  /**
   * Creates a PENDING_PAYMENT booking for the authenticated user:
   * - deposit and paymentDueAt are computed server-side (never trusted from client)
   * - the table must exist, be active and fit the party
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

    const table = await this.tables.findById(dto.tableId);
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
    if (dto.partySize > table.capacity) {
      throw new BadRequestException(
        `partySize exceeds table capacity (${table.capacity})`,
        { errorCode: 'PARTY_TOO_LARGE' },
      );
    }

    const depositAmountPaisa = dto.partySize * this.depositPerSeatPaisa;
    const paymentDueAt = new Date(now.getTime() + this.holdMinutes * 60_000);

    try {
      return await this.bookings.createWithHoldExpiry({
        customerId: actor.id,
        tableId: dto.tableId,
        startsAt,
        endsAt,
        partySize: dto.partySize,
        depositAmountPaisa,
        paymentDueAt,
        notes: dto.notes ?? null,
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
    const { bookings, total } = await this.bookings.list({
      skip,
      take,
      customerId,
      tableId: query.tableId,
      status: query.status,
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
    if (
      !booking ||
      (actor.role === Role.CUSTOMER && booking.customerId !== actor.id)
    ) {
      // 404 (not 403) so customers cannot probe other people's booking ids.
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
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
    if (
      !booking ||
      (actor.role === Role.CUSTOMER && booking.customerId !== actor.id)
    ) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }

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

    const cancelled = await this.bookings.cancelBooking(
      id,
      actor.id,
      dto?.reason ?? null,
      now,
    );
    if (!cancelled) {
      const latest = await this.bookings.findByIdWithRelations(id);
      if (latest?.status === BookingStatus.CANCELLED) return latest;
      throw new ConflictException(
        'Booking could not be cancelled in its current state',
        { errorCode: 'BOOKING_NOT_CANCELLABLE' },
      );
    }
    return cancelled;
  }

  /** Staff/admin terminal transitions for a CONFIRMED booking. */
  async updateStatus(
    id: string,
    dto: UpdateBookingStatusDto,
  ): Promise<BookingWithRelations> {
    const now = new Date();
    await this.bookings.sweepExpiredHolds(now);

    const booking = await this.bookings.findByIdWithRelations(id);
    if (!booking) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    if (booking.status === dto.status) return booking; // idempotent
    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException(
        `Cannot transition booking from ${booking.status} to ${dto.status}`,
        { errorCode: 'INVALID_STATUS_TRANSITION' },
      );
    }

    return this.bookings.updateStatus(
      id,
      dto.status as BookingStatus,
      dto.status === 'COMPLETED' ? now : null,
    );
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
}
