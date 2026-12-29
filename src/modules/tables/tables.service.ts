import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  buildPaginatedResult,
  getPaginationParams,
  PaginatedResult,
} from '../../common/dto/pagination-query.dto';
import { isUniqueConstraintError } from '../../common/utils/database-errors';
import { Role, Table } from '../../generated/prisma/client';
import { ScheduleService } from '../schedule/schedule.service';
import { CreateTableDto } from './dto/create-table.dto';
import { ListTablesQueryDto } from './dto/list-tables-query.dto';
import { TableAvailabilityQueryDto } from './dto/table-availability-query.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import {
  TableCapacityConflictError,
  TableHasUpcomingBookingsError,
  TablesRepository,
} from './tables.repository';

const MIN_WINDOW_MINUTES = 30;
const MAX_WINDOW_HOURS = 12;

export interface TableAvailability {
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  area: string | null;
  tables: Table[];
}

@Injectable()
export class TablesService {
  constructor(
    private readonly tables: TablesRepository,
    private readonly schedule: ScheduleService,
  ) {}

  async create(dto: CreateTableDto): Promise<Table> {
    const name = dto.name.trim();
    const existing = await this.tables.findByNameInsensitive(name);
    if (existing) {
      throw new ConflictException('A table with this name already exists', {
        errorCode: 'TABLE_NAME_TAKEN',
      });
    }

    try {
      return await this.tables.create({
        name,
        capacity: dto.capacity,
        area: dto.area ?? null,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('A table with this name already exists', {
          errorCode: 'TABLE_NAME_TAKEN',
        });
      }
      throw error;
    }
  }

  async list(
    query: ListTablesQueryDto,
    actor: AuthenticatedUser,
  ): Promise<PaginatedResult<Table>> {
    const { page, limit, skip, take } = getPaginationParams(query);
    // Only admins may see out-of-service tables or filter by isActive;
    // everyone else is always restricted to active tables.
    const isActive = actor.role === Role.ADMIN ? query.isActive : true;
    const { tables, total } = await this.tables.list({
      skip,
      take,
      isActive,
      area: query.area,
      minCapacity: query.minCapacity,
      search: query.search,
    });
    return buildPaginatedResult(tables, total, page, limit);
  }

  async getById(id: string, actor: AuthenticatedUser): Promise<Table> {
    const table = await this.tables.findById(id);
    if (!table || (actor.role !== Role.ADMIN && !table.isActive)) {
      throw new NotFoundException('Table not found', {
        errorCode: 'TABLE_NOT_FOUND',
      });
    }
    return table;
  }

  async update(id: string, dto: UpdateTableDto): Promise<Table> {
    const hasChanges =
      dto.name !== undefined ||
      dto.capacity !== undefined ||
      dto.area !== undefined ||
      dto.isActive !== undefined;
    if (!hasChanges) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }

    const target = await this.tables.findById(id);
    if (!target) {
      throw new NotFoundException('Table not found', {
        errorCode: 'TABLE_NOT_FOUND',
      });
    }

    let normalizedName: string | undefined;
    if (dto.name !== undefined) {
      normalizedName = dto.name.trim();
      const duplicate = await this.tables.findByNameInsensitive(
        normalizedName,
        id,
      );
      if (duplicate) {
        throw new ConflictException('A table with this name already exists', {
          errorCode: 'TABLE_NAME_TAKEN',
        });
      }
    }

    if (dto.isActive === false && target.isActive) {
      await this.assertNoUpcomingBlockingBookings(id);
    }

    try {
      return await this.tables.update(id, {
        ...(normalizedName !== undefined ? { name: normalizedName } : {}),
        ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
        ...(dto.area !== undefined ? { area: dto.area ?? null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      });
    } catch (error) {
      if (error instanceof TableCapacityConflictError) {
        throw new ConflictException(
          'Cannot lower capacity below the party size of upcoming active bookings; cancel or reassign them first',
          { errorCode: 'TABLE_CAPACITY_CONFLICT' },
        );
      }
      if (error instanceof TableHasUpcomingBookingsError) {
        throw new ConflictException(
          'Table has upcoming active bookings; cancel or reassign them first',
          { errorCode: 'TABLE_HAS_UPCOMING_BOOKINGS' },
        );
      }
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('A table with this name already exists', {
          errorCode: 'TABLE_NAME_TAKEN',
        });
      }
      throw error;
    }
  }

  async deactivate(id: string): Promise<void> {
    const target = await this.tables.findById(id);
    if (!target) {
      throw new NotFoundException('Table not found', {
        errorCode: 'TABLE_NOT_FOUND',
      });
    }
    if (!target.isActive) return; // idempotent

    await this.assertNoUpcomingBlockingBookings(id);
    try {
      await this.tables.deactivate(id);
    } catch (error) {
      if (error instanceof TableHasUpcomingBookingsError) {
        throw new ConflictException(
          'Table has upcoming active bookings; cancel or reassign them first',
          { errorCode: 'TABLE_HAS_UPCOMING_BOOKINGS' },
        );
      }
      throw error;
    }
  }

  async getAvailability(
    query: TableAvailabilityQueryDto,
  ): Promise<TableAvailability> {
    const startsAt = new Date(query.startsAt);
    const endsAt = new Date(query.endsAt);
    const now = new Date();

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
      durationMinutes < MIN_WINDOW_MINUTES ||
      durationMinutes > MAX_WINDOW_HOURS * 60
    ) {
      throw new BadRequestException(
        `Booking window must be between ${MIN_WINDOW_MINUTES} minutes and ${MAX_WINDOW_HOURS} hours`,
        { errorCode: 'INVALID_TIME_WINDOW' },
      );
    }

    await this.schedule.assertOpenForBooking(startsAt, endsAt);

    const tables = await this.tables.findAvailable({
      startsAt,
      endsAt,
      partySize: query.partySize,
      area: query.area,
      now,
    });

    return {
      startsAt,
      endsAt,
      partySize: query.partySize,
      area: query.area ?? null,
      tables,
    };
  }

  private async assertNoUpcomingBlockingBookings(
    tableId: string,
  ): Promise<void> {
    const count = await this.tables.countUpcomingBlockingBookings(
      tableId,
      new Date(),
    );
    if (count > 0) {
      throw new ConflictException(
        'Table has upcoming active bookings; cancel or reassign them first',
        { errorCode: 'TABLE_HAS_UPCOMING_BOOKINGS' },
      );
    }
  }
}
