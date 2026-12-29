import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isUniqueConstraintError } from '../../common/utils/database-errors';
import { nptWallClock } from '../../common/utils/npt-time';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BranchesService } from '../branches/branches.service';
import {
  CreatePromoCodeDto,
  UpdatePromoCodeDto,
} from './dto/promo.dto';
import {
  CreateSpecialEventDto,
  ListEventsQueryDto,
  UpdateSpecialEventDto,
} from './dto/event.dto';

const EVENT_INCLUDE = {
  branch: { select: { id: true, name: true } },
  menuItems: {
    select: {
      menuItem: {
        select: {
          id: true,
          name: true,
          description: true,
          category: true,
          pricePaisa: true,
          isAvailable: true,
        },
      },
    },
  },
} as const;

@Injectable()
export class PromotionsService {
  private readonly defaultDepositPerSeatPaisa: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly branches: BranchesService,
    config: ConfigService,
  ) {
    this.defaultDepositPerSeatPaisa = config.get<number>(
      'DEPOSIT_PER_SEAT_PAISA',
      50_000,
    );
  }

  listPromoCodes() {
    return this.prisma.promoCode.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async createPromoCode(dto: CreatePromoCodeDto) {
    const code = dto.code.trim().toUpperCase();
    if (await this.prisma.promoCode.findUnique({ where: { code } })) {
      throw new ConflictException('Promo code already exists', {
        errorCode: 'PROMO_CODE_TAKEN',
      });
    }
    try {
      return await this.prisma.promoCode.create({
        data: {
          code,
          description: dto.description?.trim() || null,
          discountPercent: dto.discountPercent,
          maxUses: dto.maxUses ?? null,
          validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('Promo code already exists', {
          errorCode: 'PROMO_CODE_TAKEN',
        });
      }
      throw error;
    }
  }

  async updatePromoCode(id: string, dto: UpdatePromoCodeDto) {
    const existing = await this.prisma.promoCode.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Promo code not found', {
        errorCode: 'PROMO_NOT_FOUND',
      });
    }
    const hasChanges =
      dto.description !== undefined ||
      dto.discountPercent !== undefined ||
      dto.maxUses !== undefined ||
      dto.validUntil !== undefined ||
      dto.isActive !== undefined;
    if (!hasChanges) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }
    return this.prisma.promoCode.update({
      where: { id },
      data: {
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() || null }
          : {}),
        ...(dto.discountPercent !== undefined
          ? { discountPercent: dto.discountPercent }
          : {}),
        ...(dto.maxUses !== undefined ? { maxUses: dto.maxUses } : {}),
        ...(dto.validUntil !== undefined
          ? { validUntil: dto.validUntil ? new Date(dto.validUntil) : null }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deactivatePromoCode(id: string) {
    await this.updatePromoCode(id, { isActive: false });
    return this.prisma.promoCode.findUniqueOrThrow({ where: { id } });
  }

  async listEvents(query: ListEventsQueryDto) {
    const branchId = await this.branches.resolveBranchId(query.branchId);
    const date = query.date ?? nptWallClock(new Date()).date;
    return this.prisma.specialEvent.findMany({
      where: {
        isActive: true,
        OR: [{ branchId: null }, { branchId }],
        startDate: { lte: date },
        endDate: { gte: date },
      },
      include: EVENT_INCLUDE,
      orderBy: [{ startDate: 'asc' }, { name: 'asc' }],
    });
  }

  listAllEvents() {
    return this.prisma.specialEvent.findMany({
      include: EVENT_INCLUDE,
      orderBy: [{ startDate: 'desc' }, { name: 'asc' }],
    });
  }

  async createEvent(dto: CreateSpecialEventDto) {
    this.assertDateRange(dto.startDate, dto.endDate);
    const branchId = dto.branchId ?? null;
    if (branchId) await this.branches.getById(branchId);
    const menuItemIds = await this.validateMenuItems(
      dto.menuItemIds ?? [],
      branchId,
    );
    return this.prisma.specialEvent.create({
      data: {
        branchId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        startDate: dto.startDate,
        endDate: dto.endDate,
        depositPerSeatPaisa: dto.depositPerSeatPaisa ?? null,
        isActive: dto.isActive ?? true,
        ...(menuItemIds.length > 0
          ? {
              menuItems: {
                create: menuItemIds.map((menuItemId) => ({ menuItemId })),
              },
            }
          : {}),
      },
      include: EVENT_INCLUDE,
    });
  }

  async updateEvent(id: string, dto: UpdateSpecialEventDto) {
    const existing = await this.prisma.specialEvent.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Special event not found', {
        errorCode: 'EVENT_NOT_FOUND',
      });
    }
    const hasChanges =
      dto.branchId !== undefined ||
      dto.name !== undefined ||
      dto.description !== undefined ||
      dto.startDate !== undefined ||
      dto.endDate !== undefined ||
      dto.depositPerSeatPaisa !== undefined ||
      dto.menuItemIds !== undefined ||
      dto.isActive !== undefined;
    if (!hasChanges) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }
    const branchId =
      dto.branchId !== undefined ? dto.branchId : existing.branchId;
    const startDate = dto.startDate ?? existing.startDate;
    const endDate = dto.endDate ?? existing.endDate;
    this.assertDateRange(startDate, endDate);
    if (branchId && branchId !== existing.branchId) {
      await this.branches.getById(branchId);
    }
    const menuItemIds =
      dto.menuItemIds !== undefined
        ? await this.validateMenuItems(dto.menuItemIds, branchId)
        : undefined;

    return this.prisma.$transaction(async (tx) => {
      await tx.specialEvent.update({
        where: { id },
        data: {
          ...(dto.branchId !== undefined ? { branchId } : {}),
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.startDate !== undefined ? { startDate } : {}),
          ...(dto.endDate !== undefined ? { endDate } : {}),
          ...(dto.depositPerSeatPaisa !== undefined
            ? { depositPerSeatPaisa: dto.depositPerSeatPaisa }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      if (menuItemIds !== undefined) {
        await tx.specialEventMenuItem.deleteMany({ where: { eventId: id } });
        if (menuItemIds.length > 0) {
          await tx.specialEventMenuItem.createMany({
            data: menuItemIds.map((menuItemId) => ({
              eventId: id,
              menuItemId,
            })),
          });
        }
      }
      return tx.specialEvent.findUniqueOrThrow({
        where: { id },
        include: EVENT_INCLUDE,
      });
    });
  }

  async deactivateEvent(id: string) {
    await this.updateEvent(id, { isActive: false });
    return this.prisma.specialEvent.findUniqueOrThrow({
      where: { id },
      include: EVENT_INCLUDE,
    });
  }

  /**
   * Finds the active special event for a branch/NPT date and validates a
   * promo code. Branch-specific events win over global events.
   */
  async quoteForBooking(params: {
    branchId: string;
    startsAt: Date;
    partySize: number;
    promoCode?: string | null;
    now: Date;
  }) {
    const date = nptWallClock(params.startsAt).date;
    const event =
      (await this.prisma.specialEvent.findFirst({
        where: {
          isActive: true,
          branchId: params.branchId,
          startDate: { lte: date },
          endDate: { gte: date },
        },
        include: EVENT_INCLUDE,
        orderBy: [{ startDate: 'desc' }],
      })) ??
      (await this.prisma.specialEvent.findFirst({
        where: {
          isActive: true,
          branchId: null,
          startDate: { lte: date },
          endDate: { gte: date },
        },
        include: EVENT_INCLUDE,
        orderBy: [{ startDate: 'desc' }],
      }));

    const normalizedCode = params.promoCode?.trim().toUpperCase();
    let promo = null;
    if (normalizedCode) {
      promo = await this.prisma.promoCode.findUnique({
        where: { code: normalizedCode },
      });
      if (!promo || !promo.isActive) {
        throw new BadRequestException('Promo code is not valid', {
          errorCode: 'PROMO_INVALID',
        });
      }
      if (promo.validUntil && promo.validUntil.getTime() <= params.now.getTime()) {
        throw new BadRequestException('Promo code has expired', {
          errorCode: 'PROMO_EXPIRED',
        });
      }
      if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
        throw new ConflictException('Promo code has no uses left', {
          errorCode: 'PROMO_EXHAUSTED',
        });
      }
    }

    const depositPerSeatPaisa =
      event?.depositPerSeatPaisa ?? this.defaultDepositPerSeatPaisa;
    const baseDepositPaisa = params.partySize * depositPerSeatPaisa;
    const discountAmountPaisa = promo
      ? Math.floor((baseDepositPaisa * promo.discountPercent) / 100)
      : 0;

    return {
      event,
      promo,
      baseDepositPaisa,
      discountAmountPaisa,
      depositAmountPaisa: Math.max(0, baseDepositPaisa - discountAmountPaisa),
    };
  }

  private assertDateRange(startDate: string, endDate: string): void {
    if (startDate > endDate) {
      throw new BadRequestException('startDate must be before or equal to endDate', {
        errorCode: 'INVALID_EVENT_DATES',
      });
    }
  }

  private async validateMenuItems(
    menuItemIds: string[],
    branchId: string | null,
  ): Promise<string[]> {
    const unique = Array.from(new Set(menuItemIds));
    if (unique.length === 0) return unique;
    const items = await this.prisma.menuItem.findMany({
      where: { id: { in: unique } },
      select: { id: true, branchId: true },
    });
    if (items.length !== unique.length) {
      throw new BadRequestException('One or more menu items were not found', {
        errorCode: 'EVENT_MENU_ITEM_NOT_FOUND',
      });
    }
    if (branchId && items.some((item) => item.branchId !== branchId)) {
      throw new BadRequestException(
        'All set-menu items must belong to the event branch',
        { errorCode: 'EVENT_MENU_BRANCH_MISMATCH' },
      );
    }
    return unique;
  }
}
