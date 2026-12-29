import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { formatMinute, nptWallClock } from '../../common/utils/npt-time';
import { Holiday, OpeningHour } from '../../generated/prisma/client';
import { BranchesService } from '../branches/branches.service';
import { CreateHolidayDto, OpeningHourDto } from './dto/schedule.dto';
import { ScheduleRepository } from './schedule.repository';

export interface DayWindow {
  date: string;
  isClosed: boolean;
  openMinute: number | null;
  closeMinute: number | null;
  /** Holiday name or weekday label for display. */
  label: string;
  holidayName: string | null;
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

@Injectable()
export class ScheduleService {
  constructor(
    private readonly schedule: ScheduleRepository,
    private readonly branches: BranchesService,
  ) {}

  async getSchedule(branchId?: string): Promise<{
    branchId: string;
    timezone: string;
    utcOffset: string;
    hours: OpeningHour[];
    holidays: Holiday[];
  }> {
    const resolvedBranchId = await this.branches.resolveBranchId(branchId);
    const [hours, holidays] = await Promise.all([
      this.schedule.listHours(resolvedBranchId),
      this.schedule.listHolidays(resolvedBranchId),
    ]);
    return {
      branchId: resolvedBranchId,
      timezone: 'Asia/Kathmandu',
      utcOffset: '+05:45',
      hours,
      holidays,
    };
  }

  async updateHours(
    hours: OpeningHourDto[],
    branchId?: string,
  ): Promise<OpeningHour[]> {
    const resolvedBranchId = await this.branches.resolveBranchId(branchId);
    const days = new Set(hours.map((hour) => hour.dayOfWeek));
    if (days.size !== 7) {
      throw new BadRequestException('Provide exactly one entry for each weekday', {
        errorCode: 'INVALID_SCHEDULE',
      });
    }
    for (const hour of hours) {
      if (hour.closeMinute <= hour.openMinute) {
        throw new BadRequestException(
          `closeMinute must be after openMinute for dayOfWeek ${hour.dayOfWeek}`,
          { errorCode: 'INVALID_SCHEDULE' },
        );
      }
    }
    return this.schedule.replaceHours(resolvedBranchId, hours);
  }

  async createHoliday(
    dto: CreateHolidayDto,
    branchId?: string,
  ): Promise<Holiday> {
    const resolvedBranchId = await this.branches.resolveBranchId(branchId);
    const parsed = new Date(`${dto.date}T00:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== dto.date
    ) {
      throw new BadRequestException('date must be a real calendar date', {
        errorCode: 'INVALID_HOLIDAY_DATE',
      });
    }
    if (!dto.isClosed && (dto.openMinute == null || dto.closeMinute == null)) {
      throw new BadRequestException(
        'openMinute and closeMinute are required when isClosed is false',
        { errorCode: 'INVALID_SCHEDULE' },
      );
    }
    if (dto.isClosed && (dto.openMinute != null || dto.closeMinute != null)) {
      throw new BadRequestException(
        'openMinute and closeMinute must be omitted for a full-day closure',
        { errorCode: 'INVALID_SCHEDULE' },
      );
    }
    if (
      !dto.isClosed &&
      dto.closeMinute != null &&
      dto.openMinute != null &&
      dto.closeMinute <= dto.openMinute
    ) {
      throw new BadRequestException('closeMinute must be after openMinute', {
        errorCode: 'INVALID_SCHEDULE',
      });
    }
    return this.schedule.createHoliday(resolvedBranchId, {
      date: dto.date,
      name: dto.name,
      isClosed: dto.isClosed,
      openMinute: dto.isClosed ? null : (dto.openMinute ?? null),
      closeMinute: dto.isClosed ? null : (dto.closeMinute ?? null),
    });
  }

  async deleteHoliday(date: string, branchId?: string): Promise<void> {
    const resolvedBranchId = await this.branches.resolveBranchId(branchId);
    const deleted = await this.schedule.deleteHoliday(resolvedBranchId, date);
    if (!deleted) {
      throw new NotFoundException('Holiday not found', {
        errorCode: 'HOLIDAY_NOT_FOUND',
      });
    }
  }

  /** Resolves the effective operating window for an NPT calendar date. */
  async getDayWindow(date: string, branchId?: string): Promise<DayWindow> {
    const resolvedBranchId = await this.branches.resolveBranchId(branchId);
    return this.getDayWindowForBranch(date, resolvedBranchId);
  }

  /** Same as getDayWindow, with an already resolved branch id. */
  async getDayWindowForBranch(
    date: string,
    branchId: string,
  ): Promise<DayWindow> {
    const [hours, holiday] = await Promise.all([
      this.schedule.listHours(branchId),
      this.schedule.findHoliday(branchId, date),
    ]);
    if (holiday) {
      return {
        date,
        isClosed: holiday.isClosed,
        openMinute: holiday.openMinute,
        closeMinute: holiday.closeMinute,
        label: holiday.name,
        holidayName: holiday.name,
      };
    }
    const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
    const hour = hours.find((entry) => entry.dayOfWeek === weekday);
    if (!hour || hour.isClosed) {
      return {
        date,
        isClosed: true,
        openMinute: hour?.openMinute ?? null,
        closeMinute: hour?.closeMinute ?? null,
        label: WEEKDAY_NAMES[weekday],
        holidayName: null,
      };
    }
    return {
      date,
      isClosed: false,
      openMinute: hour.openMinute,
      closeMinute: hour.closeMinute,
      label: WEEKDAY_NAMES[weekday],
      holidayName: null,
    };
  }

  /**
   * Rejects bookings outside opening hours or on closed days/holidays.
   * Both start and end must fall within the same NPT day's operating window.
   */
  async assertOpenForBooking(
    startsAt: Date,
    endsAt: Date,
    branchId?: string,
  ): Promise<DayWindow> {
    const resolvedBranchId = await this.branches.resolveBranchId(branchId);
    return this.assertOpenForBookingInBranch(
      startsAt,
      endsAt,
      resolvedBranchId,
    );
  }

  /** Same as assertOpenForBooking, with an already resolved branch id. */
  async assertOpenForBookingInBranch(
    startsAt: Date,
    endsAt: Date,
    branchId: string,
  ): Promise<DayWindow> {
    const start = nptWallClock(startsAt);
    const end = nptWallClock(endsAt);
    const window = await this.getDayWindowForBranch(start.date, branchId);

    if (window.isClosed || window.openMinute === null || window.closeMinute === null) {
      throw new BadRequestException(
        window.holidayName
          ? `The restaurant is closed on ${start.date} (${window.holidayName})`
          : `The restaurant is closed on ${window.label}`,
        { errorCode: 'RESTAURANT_CLOSED' },
      );
    }

    let endMinute: number;
    if (end.date === start.date) {
      endMinute = end.minute;
    } else {
      const startUtc = Date.parse(`${start.date}T00:00:00.000Z`);
      const endUtc = Date.parse(`${end.date}T00:00:00.000Z`);
      const oneDay = 24 * 60 * 60 * 1000;
      // An end at exactly 00:00 the next day is allowed when closing at 24:00.
      if (end.minute === 0 && endUtc - startUtc === oneDay && window.closeMinute === 1440) {
        endMinute = 1440;
      } else {
        throw new BadRequestException('Bookings cannot span multiple operating days', {
          errorCode: 'OUTSIDE_OPENING_HOURS',
        });
      }
    }

    if (start.minute < window.openMinute || endMinute > window.closeMinute) {
      throw new BadRequestException(
        `Bookings are accepted between ${formatMinute(window.openMinute)} and ${formatMinute(
          window.closeMinute,
        )} Nepal time`,
        { errorCode: 'OUTSIDE_OPENING_HOURS' },
      );
    }
    return window;
  }
}
