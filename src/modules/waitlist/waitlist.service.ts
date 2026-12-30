import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  WaitlistEntryWithRelations,
  WaitlistRepository,
} from './waitlist.repository';
import {
  Role,
  WaitlistStatus,
} from '../../generated/prisma/client';
import { BranchesService } from '../branches/branches.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ScheduleService } from '../schedule/schedule.service';
import {
  CreateWaitlistDto,
  ListWaitlistQueryDto,
  UpdateWaitlistStatusDto,
} from './dto/waitlist.dto';

const DEFAULT_WAIT_MINUTES = 120;
const NOTIFIED_HOLD_MINUTES = 30;

@Injectable()
export class WaitlistService {
  private readonly logger = new Logger(WaitlistService.name);

  constructor(
    private readonly waitlist: WaitlistRepository,
    private readonly branches: BranchesService,
    private readonly schedule: ScheduleService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(
    dto: CreateWaitlistDto,
    actor: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    const now = new Date();
    const startsAt = new Date(dto.startsAt);
    const endsAt = dto.endsAt
      ? new Date(dto.endsAt)
      : new Date(startsAt.getTime() + DEFAULT_WAIT_MINUTES * 60_000);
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

    const branchId = await this.branches.resolveAccessibleBranchId(
      actor,
      dto.branchId,
    );
    await this.schedule.assertOpenForBookingInBranch(
      startsAt,
      endsAt,
      branchId,
    );

    const isStaff = actor.role === Role.STAFF || actor.role === Role.ADMIN;
    const guestName = isStaff ? (dto.guestName?.trim() ?? null) : null;
    return this.waitlist.create({
      branchId,
      customerId: isStaff && guestName ? null : actor.id,
      guestName,
      guestPhone: isStaff && guestName ? (dto.guestPhone ?? null) : null,
      guestEmail: isStaff && guestName ? (dto.guestEmail ?? null) : null,
      partySize: dto.partySize,
      startsAt,
      endsAt,
      language: dto.language ?? 'en',
    });
  }

  async list(
    query: ListWaitlistQueryDto,
    actor: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations[]> {
    await this.waitlist.expireStale(new Date());
    const isStaff = actor.role === Role.STAFF || actor.role === Role.ADMIN;
    let branchId = query.branchId;
    if (actor.role === Role.STAFF) {
      this.branches.assertStaffBranch(actor, query.branchId);
      branchId = actor.branchId ?? undefined;
    }
    return this.waitlist.list({
      customerId: isStaff ? undefined : actor.id,
      branchId,
      status: query.status,
      date: query.date,
    });
  }

  async cancel(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    const entry = await this.findVisible(id, actor);
    if (entry.status !== WaitlistStatus.WAITING && entry.status !== WaitlistStatus.NOTIFIED) {
      throw new ConflictException(
        `A waitlist entry in status ${entry.status} cannot be cancelled`,
        { errorCode: 'WAITLIST_NOT_CANCELLABLE' },
      );
    }
    return this.waitlist.updateStatus(id, { status: WaitlistStatus.CANCELLED });
  }

  async updateStatus(
    id: string,
    dto: UpdateWaitlistStatusDto,
    actor: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    const entry = await this.waitlist.findById(id);
    if (!entry) {
      throw new NotFoundException('Waitlist entry not found', {
        errorCode: 'WAITLIST_NOT_FOUND',
      });
    }
    if (actor.role === Role.STAFF && entry.branchId !== actor.branchId) {
      throw new NotFoundException('Waitlist entry not found', {
        errorCode: 'WAITLIST_NOT_FOUND',
      });
    }
    if (entry.status === WaitlistStatus.CANCELLED || entry.status === WaitlistStatus.EXPIRED) {
      throw new ConflictException(
        `A waitlist entry in status ${entry.status} cannot be updated`,
        { errorCode: 'WAITLIST_NOT_UPDATABLE' },
      );
    }
    return this.waitlist.updateStatus(id, {
      status: dto.status as WaitlistStatus,
      ...(dto.status === 'NOTIFIED' ? { notifiedAt: new Date() } : {}),
    });
  }

  /**
   * Called when a booking is cancelled and a slot opens. Atomically claims
   * the oldest matching WAITING guest in the same branch whose time window
   * overlaps and whose party fits the freed capacity. Only that one guest
   * gets the 30-minute hold and the email, so several guests cannot grab the
   * same opening at once.
   */
  async notifyForFreedSlot(params: {
    branchId: string;
    startsAt: Date;
    endsAt: Date;
    capacity: number;
  }): Promise<number> {
    const now = new Date();
    if (params.startsAt.getTime() <= now.getTime() || params.capacity <= 0) {
      return 0;
    }
    const expiresAt = new Date(
      now.getTime() + NOTIFIED_HOLD_MINUTES * 60_000,
    );
    const claimed = await this.waitlist.claimNextWaitingMatch({
      branchId: params.branchId,
      startsAt: params.startsAt,
      endsAt: params.endsAt,
      capacity: params.capacity,
      now,
      expiresAt,
    });
    if (!claimed) return 0;

    const to = claimed.customer?.email ?? claimed.guestEmail;
    const name = claimed.customer?.name ?? claimed.guestName ?? 'Guest';
    const phone = claimed.customer?.phone ?? claimed.guestPhone;
    if (to) {
      try {
        await this.notifications.enqueueWaitlistOpening({
          to,
          name,
          startsAt: claimed.startsAt.toISOString(),
          partySize: claimed.partySize,
          phone: phone ?? null,
          language: claimed.language,
        });
      } catch (error) {
        this.logger.error(
          `Failed to enqueue waitlist email for ${claimed.id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }
    }
    return 1;
  }

  private async findVisible(
    id: string,
    actor: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    const entry = await this.waitlist.findById(id);
    if (!entry) {
      throw new NotFoundException('Waitlist entry not found', {
        errorCode: 'WAITLIST_NOT_FOUND',
      });
    }
    if (actor.role === Role.CUSTOMER && entry.customerId !== actor.id) {
      throw new NotFoundException('Waitlist entry not found', {
        errorCode: 'WAITLIST_NOT_FOUND',
      });
    }
    if (actor.role === Role.STAFF) {
      if (!actor.branchId) {
        throw new ForbiddenException(
          'Staff account is not assigned to a branch',
          { errorCode: 'STAFF_NO_BRANCH' },
        );
      }
      if (entry.branchId !== actor.branchId) {
        throw new NotFoundException('Waitlist entry not found', {
          errorCode: 'WAITLIST_NOT_FOUND',
        });
      }
    }
    return entry;
  }
}
