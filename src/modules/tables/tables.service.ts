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
import { BranchesService } from '../branches/branches.service';
import { ScheduleService } from '../schedule/schedule.service';
import { RealtimeService } from '../realtime/realtime.service';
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
const MAX_JOINED_TABLES = 3;

export interface TableAvailability {
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  area: string | null;
  branchId: string;
  tables: Table[];
  assignment: Table[] | null;
}

export interface FindAssignmentParams {
  branchId?: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  area?: string;
  now?: Date;
}

@Injectable()
export class TablesService {
  constructor(
    private readonly tables: TablesRepository,
    private readonly schedule: ScheduleService,
    private readonly branches: BranchesService,
    private readonly realtime: RealtimeService,
  ) {}

  async create(dto: CreateTableDto): Promise<Table> {
    const branchId = await this.branches.resolveBranchId(dto.branchId);
    const name = dto.name.trim();
    const existing = await this.tables.findByNameInsensitive(name, branchId);
    if (existing) {
      throw new ConflictException('A table with this name already exists', {
        errorCode: 'TABLE_NAME_TAKEN',
      });
    }

    try {
      const table = await this.tables.create({
        branchId,
        name,
        capacity: dto.capacity,
        area: dto.area ?? null,
      });
      this.realtime.publish({
        type: 'table.updated',
        branchId,
        tableId: table.id,
      });
      return table;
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
    let branchId = query.branchId;
    if (actor.role === Role.STAFF) {
      this.branches.assertStaffBranch(actor, query.branchId);
      branchId = actor.branchId ?? undefined;
    }
    const { tables, total } = await this.tables.list({
      skip,
      take,
      branchId,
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
    if (actor.role === Role.STAFF && table.branchId !== actor.branchId) {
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
        target.branchId,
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
      const table = await this.tables.update(id, {
        ...(normalizedName !== undefined ? { name: normalizedName } : {}),
        ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
        ...(dto.area !== undefined ? { area: dto.area ?? null } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      });
      this.realtime.publish({
        type: 'table.updated',
        branchId: table.branchId,
        tableId: table.id,
      });
      return table;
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
      this.realtime.publish({
        type: 'table.updated',
        branchId: target.branchId,
        tableId: id,
      });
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

    const branchId = await this.branches.resolveBranchId(query.branchId);
    await this.schedule.assertOpenForBookingInBranch(
      startsAt,
      endsAt,
      branchId,
    );

    const tables = await this.tables.findAvailable({
      branchId,
      startsAt,
      endsAt,
      partySize: query.partySize,
      area: query.area,
      now,
    });

    const assignment =
      tables.length > 0
        ? [tables[0]]
        : await this.findAssignment({
            branchId,
            startsAt,
            endsAt,
            partySize: query.partySize,
            area: query.area,
            now,
          });

    return {
      branchId,
      startsAt,
      endsAt,
      partySize: query.partySize,
      area: query.area ?? null,
      tables,
      assignment,
    };
  }

  /**
   * Picks the smallest single free table that fits, or joins up to three
   * free tables so a large group can sit together. Returns null when no
   * single table or combination can hold the party.
   */
  async findAssignment(params: FindAssignmentParams): Promise<Table[] | null> {
    const now = params.now ?? new Date();
    const branchId = await this.branches.resolveBranchId(params.branchId);
    const free = await this.tables.findFreeTables({
      branchId,
      startsAt: params.startsAt,
      endsAt: params.endsAt,
      area: params.area,
      now,
    });
    return this.pickTables(free, params.partySize);
  }

  /** Same algorithm with an already resolved branch id (used by bookings). */
  async findAssignmentInBranch(
    params: FindAssignmentParams & { branchId: string },
  ): Promise<Table[] | null> {
    const now = params.now ?? new Date();
    const free = await this.tables.findFreeTables({
      branchId: params.branchId,
      startsAt: params.startsAt,
      endsAt: params.endsAt,
      area: params.area,
      now,
    });
    return this.pickTables(free, params.partySize);
  }

  pickTables(free: Table[], partySize: number): Table[] | null {
    if (free.length === 0) return null;
    const singles = free
      .filter((table) => table.capacity >= partySize)
      .sort(
        (a, b) =>
          a.capacity - b.capacity || a.name.localeCompare(b.name),
      );
    if (singles.length > 0) return [singles[0]];

    // No single table fits: join the fewest tables whose total capacity fits.
    // Prefer combinations in the same area, then the smallest total capacity.
    let best: Table[] | null = null;
    let bestScore: [number, number, number] | null = null;
    const maxPick = Math.min(MAX_JOINED_TABLES, free.length);
    const candidates = [...free].sort(
      (a, b) => b.capacity - a.capacity || a.name.localeCompare(b.name),
    );

    for (let size = 2; size <= maxPick; size += 1) {
      const visit = (start: number, chosen: Table[]) => {
        if (chosen.length === size) {
          const total = chosen.reduce((sum, table) => sum + table.capacity, 0);
          if (total < partySize) return;
          const areas = new Set(chosen.map((table) => table.area ?? ''));
          const sameArea = areas.size === 1 ? 0 : 1;
          const score: [number, number, number] = [sameArea, total, size];
          if (
            !bestScore ||
            score[0] < bestScore[0] ||
            (score[0] === bestScore[0] && score[1] < bestScore[1]) ||
            (score[0] === bestScore[0] &&
              score[1] === bestScore[1] &&
              score[2] < bestScore[2])
          ) {
            best = [...chosen];
            bestScore = score;
          }
          return;
        }
        for (let index = start; index < candidates.length; index += 1) {
          chosen.push(candidates[index]);
          visit(index + 1, chosen);
          chosen.pop();
        }
      };
      visit(0, []);
    }
    return best;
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
