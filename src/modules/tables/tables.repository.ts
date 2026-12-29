import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  BookingStatus,
  Prisma,
  Table,
} from '../../generated/prisma/client';

export interface CreateTableData {
  branchId: string;
  name: string;
  capacity: number;
  area?: string | null;
}

export interface UpdateTableData {
  name?: string;
  capacity?: number;
  area?: string | null;
  isActive?: boolean;
}

export interface ListTablesParams {
  skip: number;
  take: number;
  branchId?: string;
  area?: string;
  isActive?: boolean;
  minCapacity?: number;
  search?: string;
}

export interface FindAvailableTablesParams {
  branchId: string;
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  area?: string;
  /** Reference time for deciding whether an unpaid hold has expired. */
  now: Date;
}

export interface FindFreeTablesParams {
  branchId: string;
  startsAt: Date;
  endsAt: Date;
  area?: string;
  now: Date;
}

/**
 * A booking blocks its table if it is CONFIRMED, or if it is an unpaid hold
 * (PENDING_PAYMENT) whose paymentDueAt has not passed yet. Expired holds are
 * ignored here and are lazily swept inside the Bookings module.
 */
export function blockingBookingWhere(now: Date): Prisma.BookingWhereInput {
  return {
    OR: [
      { status: BookingStatus.CONFIRMED },
      { status: BookingStatus.PENDING_PAYMENT, paymentDueAt: null },
      { status: BookingStatus.PENDING_PAYMENT, paymentDueAt: { gt: now } },
    ],
  };
}

/** Raised when lowering capacity would conflict with an upcoming booking. */
export class TableCapacityConflictError extends Error {
  constructor(readonly tableId: string) {
    super('Upcoming bookings exceed the new table capacity');
    this.name = 'TableCapacityConflictError';
  }
}

/** Raised when deactivating would conflict with an upcoming booking. */
export class TableHasUpcomingBookingsError extends Error {
  constructor(readonly tableId: string) {
    super('Table has upcoming active bookings');
    this.name = 'TableHasUpcomingBookingsError';
  }
}

@Injectable()
export class TablesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Table | null> {
    return this.prisma.table.findUnique({ where: { id } });
  }

  /** All active tables ordered by name, for the staff day timeline. */
  listActive(branchId?: string): Promise<Table[]> {
    return this.prisma.table.findMany({
      where: {
        isActive: true,
        ...(branchId ? { branchId } : {}),
      },
      orderBy: [{ name: 'asc' }],
    });
  }

  findByBranch(branchId: string): Promise<Table[]> {
    return this.prisma.table.findMany({
      where: { branchId, isActive: true },
      orderBy: [{ name: 'asc' }],
    });
  }

  findByNameInsensitive(
    name: string,
    branchId: string,
    excludeId?: string,
  ): Promise<Table | null> {
    return this.prisma.table.findFirst({
      where: {
        branchId,
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
  }

  create(data: CreateTableData): Promise<Table> {
    return this.prisma.table.create({
      data: {
        branchId: data.branchId,
        name: data.name,
        capacity: data.capacity,
        area: data.area ?? null,
      },
    });
  }

  async update(id: string, data: UpdateTableData): Promise<Table> {
    return this.prisma.$transaction(async (tx) => {
      const needsLock = data.capacity !== undefined || data.isActive === false;
      if (needsLock) {
        // Serialise with booking creation (which also locks the Table row)
        // so an admin cannot lower capacity or deactivate underneath a newly
        // created booking.
        await tx.$queryRaw`SELECT id FROM "Table" WHERE id = ${id} FOR UPDATE`;
        const now = new Date();
        const blocking = {
          tableId: id,
          endsAt: { gt: now },
          ...blockingBookingWhere(now),
        };
        if (data.capacity !== undefined) {
          const oversized = await tx.booking.count({
            where: { ...blocking, partySize: { gt: data.capacity } },
          });
          if (oversized > 0) throw new TableCapacityConflictError(id);
        }
        if (data.isActive === false) {
          const existingTable = await tx.table.findUnique({
            where: { id },
            select: { isActive: true },
          });
          if (existingTable?.isActive) {
            const upcoming = await tx.booking.count({ where: blocking });
            if (upcoming > 0) throw new TableHasUpcomingBookingsError(id);
          }
        }
      }

      return tx.table.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.capacity !== undefined ? { capacity: data.capacity } : {}),
          ...(data.area !== undefined ? { area: data.area } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        },
      });
    });
  }

  async list(
    params: ListTablesParams,
  ): Promise<{ tables: Table[]; total: number }> {
    const where: Prisma.TableWhereInput = {
      ...(params.branchId ? { branchId: params.branchId } : {}),
      ...(params.isActive !== undefined ? { isActive: params.isActive } : {}),
      ...(params.area
        ? { area: { equals: params.area, mode: 'insensitive' } }
        : {}),
      ...(params.minCapacity !== undefined
        ? { capacity: { gte: params.minCapacity } }
        : {}),
      ...(params.search
        ? {
            OR: [
              { name: { contains: params.search, mode: 'insensitive' } },
              { area: { contains: params.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [tables, total] = await this.prisma.$transaction([
      this.prisma.table.findMany({
        where,
        orderBy: [{ name: 'asc' }],
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.table.count({ where }),
    ]);

    return { tables, total };
  }

  /** Where-clause for tables free (primary or joined) during a window. */
  private freeTableWhere(params: {
    branchId: string;
    startsAt: Date;
    endsAt: Date;
    area?: string;
    now: Date;
  }): Prisma.TableWhereInput {
    const overlap: Prisma.BookingWhereInput = {
      AND: [
        { startsAt: { lt: params.endsAt } },
        { endsAt: { gt: params.startsAt } },
        blockingBookingWhere(params.now),
      ],
    };
    return {
      isActive: true,
      branchId: params.branchId,
      ...(params.area
        ? { area: { equals: params.area, mode: 'insensitive' } }
        : {}),
      bookings: { none: overlap },
      joinedIn: { none: { booking: overlap } },
    };
  }

  findAvailable(params: FindAvailableTablesParams): Promise<Table[]> {
    return this.prisma.table.findMany({
      where: {
        ...this.freeTableWhere(params),
        capacity: { gte: params.partySize },
      },
      orderBy: [{ capacity: 'asc' }, { name: 'asc' }],
    });
  }

  /** All active free tables in a branch (any capacity), for auto-assignment. */
  findFreeTables(params: FindFreeTablesParams): Promise<Table[]> {
    return this.prisma.table.findMany({
      where: this.freeTableWhere(params),
      orderBy: [{ capacity: 'asc' }, { name: 'asc' }],
    });
  }

  countUpcomingBlockingBookings(tableId: string, now: Date): Promise<number> {
    return this.prisma.booking.count({
      where: {
        AND: [
          { endsAt: { gt: now } },
          blockingBookingWhere(now),
          {
            OR: [
              { tableId },
              { joinedTables: { some: { tableId } } },
            ],
          },
        ],
      },
    });
  }

  async deactivate(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Table" WHERE id = ${id} FOR UPDATE`;
      const table = await tx.table.findUnique({
        where: { id },
        select: { isActive: true },
      });
      if (!table?.isActive) return; // idempotent

      const now = new Date();
      const upcoming = await tx.booking.count({
        where: {
          AND: [
            { endsAt: { gt: now } },
            blockingBookingWhere(now),
            {
              OR: [
                { tableId: id },
                { joinedTables: { some: { tableId: id } } },
              ],
            },
          ],
        },
      });
      if (upcoming > 0) throw new TableHasUpcomingBookingsError(id);

      await tx.table.update({ where: { id }, data: { isActive: false } });
    });
  }
}
