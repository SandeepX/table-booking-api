import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  Prisma,
  WaitlistEntry,
  WaitlistStatus,
} from '../../generated/prisma/client';

export const WAITLIST_INCLUDE = {
  customer: { select: { id: true, name: true, email: true, phone: true } },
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

  findWaitingMatches(params: {
    branchId: string;
    startsAt: Date;
    endsAt: Date;
    capacity: number;
    now: Date;
  }): Promise<WaitlistEntryWithRelations[]> {
    return this.prisma.waitlistEntry.findMany({
      where: {
        branchId: params.branchId,
        status: WaitlistStatus.WAITING,
        partySize: { lte: params.capacity },
        startsAt: { gt: params.now, lt: params.endsAt },
        endsAt: { gt: params.startsAt },
      },
      include: WAITLIST_INCLUDE,
      orderBy: [{ createdAt: 'asc' }],
      take: 10,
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

  /** Marks a batch as NOTIFIED with an expiry hold. */
  async markNotified(ids: string[], now: Date, expiresAt: Date): Promise<void> {
    await this.prisma.waitlistEntry.updateMany({
      where: { id: { in: ids }, status: WaitlistStatus.WAITING },
      data: { status: WaitlistStatus.NOTIFIED, notifiedAt: now, expiresAt },
    });
  }
}

export type { WaitlistEntry };
