import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  BookingStatus,
  Prisma,
  Table,
} from '../../generated/prisma/client';

export interface CreateTableData {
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
  area?: string;
  isActive?: boolean;
  minCapacity?: number;
  search?: string;
}

export interface FindAvailableTablesParams {
  startsAt: Date;
  endsAt: Date;
  partySize: number;
  area?: string;
  /** Reference time for deciding whether an unpaid hold has expired. */
  now: Date;
}

/**
 * A booking blocks its table if it is CONFIRMED, or if it is an unpaid hold
 * (PENDING_PAYMENT) whose paymentDueAt has not passed yet. Expired holds are
 * ignored here and are lazily swept inside the Bookings module.
 */
function blockingBookingWhere(now: Date): Prisma.BookingWhereInput {
  return {
    OR: [
      { status: BookingStatus.CONFIRMED },
      { status: BookingStatus.PENDING_PAYMENT, paymentDueAt: null },
      { status: BookingStatus.PENDING_PAYMENT, paymentDueAt: { gt: now } },
    ],
  };
}

@Injectable()
export class TablesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Table | null> {
    return this.prisma.table.findUnique({ where: { id } });
  }

  findByNameInsensitive(name: string, excludeId?: string): Promise<Table | null> {
    return this.prisma.table.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
  }

  create(data: CreateTableData): Promise<Table> {
    return this.prisma.table.create({
      data: {
        name: data.name,
        capacity: data.capacity,
        area: data.area ?? null,
      },
    });
  }

  update(id: string, data: UpdateTableData): Promise<Table> {
    return this.prisma.table.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.capacity !== undefined ? { capacity: data.capacity } : {}),
        ...(data.area !== undefined ? { area: data.area } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
    });
  }

  async list(
    params: ListTablesParams,
  ): Promise<{ tables: Table[]; total: number }> {
    const where: Prisma.TableWhereInput = {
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

  findAvailable(params: FindAvailableTablesParams): Promise<Table[]> {
    return this.prisma.table.findMany({
      where: {
        isActive: true,
        capacity: { gte: params.partySize },
        ...(params.area
          ? { area: { equals: params.area, mode: 'insensitive' } }
          : {}),
        bookings: {
          none: {
            // Half-open overlap: existing.startsAt < new.endsAt AND
            // existing.endsAt > new.startsAt (touching edges are allowed).
            startsAt: { lt: params.endsAt },
            endsAt: { gt: params.startsAt },
            ...blockingBookingWhere(params.now),
          },
        },
      },
      orderBy: [{ capacity: 'asc' }, { name: 'asc' }],
    });
  }

  countUpcomingBlockingBookings(tableId: string, now: Date): Promise<number> {
    return this.prisma.booking.count({
      where: {
        tableId,
        endsAt: { gt: now },
        ...blockingBookingWhere(now),
      },
    });
  }

  async deactivate(id: string): Promise<void> {
    await this.prisma.table.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
