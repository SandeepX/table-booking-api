import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  Prisma,
  WaitlistEntry,
  WaitlistStatus,
} from '../../generated/prisma/client';

export const WAITLIST_INCLUDE = {
  customer: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      preferredLanguage: true,
    },
  },
  branch: { select: { id: true, name: true } },
} satisfies Prisma.WaitlistEntryInclude;

export type WaitlistEntryWithRelations = Prisma.WaitlistEntryGetPayload<{
  include: typeof WAITLIST_INCLUDE;
}>;

export interface CreateWaitlistData {
  branchId: string;
  customerId: string | null;
  guestName: string | null;
  guestPhone: string | null;
  guestEmail: string | null;
  partySize: number;
  startsAt: Date;
  endsAt: Date;
  language: string;
}

export interface ListWaitlistParams {
  customerId?: string;
  branchId?: string;
  status?: WaitlistStatus;
  date?: string;
}

@Injectable()
export class WaitlistRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: CreateWaitlistData): Promise<WaitlistEntryWithRelations> {
    return this.prisma.waitlistEntry.create({
      data,
      include: WAITLIST_INCLUDE,
    });
  }

  findById(id: string): Promise<WaitlistEntryWithRelations | null> {
    return this.prisma.waitlistEntry.findUnique({
      where: { id },
      include: WAITLIST_INCLUDE,
    });
  }

  list(params: ListWaitlistParams): Promise<WaitlistEntryWithRelations[]> {
    const where: Prisma.WaitlistEntryWhereInput = {
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.branchId ? { branchId: params.branchId } : {}),
      ...(params.status ? { status: params.status } : {}),
      ...(params.date
        ? {
            startsAt: {
              gte: new Date(`${params.date}T00:00:00.000+05:45`),
              lt: new Date(
                new Date(`${params.date}T00:00:00.000+05:45`).getTime() +
                  86_400_000,
              ),
            },
          }
        : {}),
    };
    return this.prisma.waitlistEntry.findMany({
      where,
      include: WAITLIST_INCLUDE,
      orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    });
  }

  /** Marks NOTIFIED entries whose hold window passed as EXPIRED. */
  async expireStale(now: Date): Promise<number> {
    const result = await this.prisma.waitlistEntry.updateMany({
      where: {
        status: WaitlistStatus.NOTIFIED,
        expiresAt: { lte: now },
      },
      data: { status: WaitlistStatus.EXPIRED },
    });
    return result.count;
  }

  /**
   * Atomically claims the oldest matching WAITING entry for one freed slot:
   * expires stale holds, locks the first candidate with FOR UPDATE SKIP LOCKED,
   * and moves it to NOTIFIED with a short hold. Concurrent calls skip the
   * locked row, so only one guest gets the slot.
   */
  async claimNextWaitingMatch(params: {
    branchId: string;
    startsAt: Date;
    endsAt: Date;
    capacity: number;
    now: Date;
    expiresAt: Date;
  }): Promise<WaitlistEntryWithRelations | null> {
    const slotKey = `${params.branchId}|${params.startsAt.toISOString()}|${params.endsAt.toISOString()}`;
    return this.prisma.$transaction(async (tx) => {
      // Serialize notifications for the same freed slot window.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${slotKey}))`;
      await tx.waitlistEntry.updateMany({
        where: {
          status: WaitlistStatus.NOTIFIED,
          expiresAt: { lte: params.now },
        },
        data: { status: WaitlistStatus.EXPIRED },
      });
      // One active hold per overlapping window: do not let several guests
      // receive the same opening while a hold is still running.
      const activeHold = await tx.waitlistEntry.findFirst({
        where: {
          branchId: params.branchId,
          status: WaitlistStatus.NOTIFIED,
          expiresAt: { gt: params.now },
          startsAt: { lt: params.endsAt },
          endsAt: { gt: params.startsAt },
        },
        select: { id: true },
      });
      if (activeHold) return null;
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM "WaitlistEntry"
        WHERE "branchId" = ${params.branchId}::uuid
          AND status = 'WAITING'::"WaitlistStatus"
          AND "partySize" <= ${params.capacity}
          AND "startsAt" > ${params.now}
          AND "startsAt" < ${params.endsAt}
          AND "endsAt" > ${params.startsAt}
        ORDER BY "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `;
      const row = rows[0];
      if (!row) return null;
      return tx.waitlistEntry.update({
        where: { id: row.id },
        data: {
          status: WaitlistStatus.NOTIFIED,
          notifiedAt: params.now,
          expiresAt: params.expiresAt,
        },
        include: WAITLIST_INCLUDE,
      });
    });
  }

  updateStatus(
    id: string,
    data: {
      status: WaitlistStatus;
      notifiedAt?: Date;
      expiresAt?: Date;
    },
  ): Promise<WaitlistEntryWithRelations> {
    return this.prisma.waitlistEntry.update({
      where: { id },
      data,
      include: WAITLIST_INCLUDE,
    });
  }

}

export type { WaitlistEntry };
