import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  BookingStatus,
  MenuItem,
  Role,
} from '../../generated/prisma/client';
import { BookingWithRelations } from '../bookings/bookings.repository';
import { BranchesService } from '../branches/branches.service';
import {
  CreateMenuItemDto,
  ListMenuQueryDto,
  PreOrderItemsDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';
import { MenuRepository } from './menu.repository';

@Injectable()
export class MenuService {
  constructor(
    private readonly menu: MenuRepository,
    private readonly branches: BranchesService,
  ) {}

  async list(
    query: ListMenuQueryDto,
    actor: AuthenticatedUser | null,
  ): Promise<MenuItem[]> {
    let branchId: string;
    let includeInactive = query.includeInactive;
    if (actor?.role === Role.STAFF) {
      // Staff can only read their own branch menu and its inactive items.
      branchId = await this.branches.resolveAccessibleBranchId(
        actor,
        query.branchId,
      );
    } else {
      branchId = await this.branches.resolveBranchId(query.branchId);
      // Inactive items are only for admins (and staff, handled above).
      if (actor?.role !== Role.ADMIN) includeInactive = false;
    }
    return this.menu.list({
      branchId,
      category: query.category,
      includeInactive,
    });
  }

  async create(dto: CreateMenuItemDto): Promise<MenuItem> {
    const branchId = await this.branches.resolveBranchId(dto.branchId);
    return this.menu.create({
      branchId,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      category: dto.category?.trim() || 'Main',
      pricePaisa: dto.pricePaisa,
    });
  }

  async update(id: string, dto: UpdateMenuItemDto): Promise<MenuItem> {
    const existing = await this.menu.findById(id);
    if (!existing) {
      throw new NotFoundException('Menu item not found', {
        errorCode: 'MENU_ITEM_NOT_FOUND',
      });
    }
    if (
      dto.name === undefined &&
      dto.description === undefined &&
      dto.category === undefined &&
      dto.pricePaisa === undefined &&
      dto.isAvailable === undefined &&
      dto.isActive === undefined
    ) {
      throw new BadRequestException('At least one field must be provided', {
        errorCode: 'NO_UPDATE_FIELDS',
      });
    }
    return this.menu.update(id, {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description?.trim() || null }
        : {}),
      ...(dto.category !== undefined
        ? { category: dto.category.trim() || 'Main' }
        : {}),
      ...(dto.pricePaisa !== undefined ? { pricePaisa: dto.pricePaisa } : {}),
      ...(dto.isAvailable !== undefined
        ? { isAvailable: dto.isAvailable }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    });
  }

  async deactivate(id: string): Promise<void> {
    const existing = await this.menu.findById(id);
    if (!existing) {
      throw new NotFoundException('Menu item not found', {
        errorCode: 'MENU_ITEM_NOT_FOUND',
      });
    }
    if (!existing.isActive) return;
    await this.menu.update(id, { isActive: false });
  }

  /**
   * Replaces the pre-ordered dishes for a booking. Customers may update their
   * own unpaid/confirmed booking before it starts; staff may update any.
   */
  async preOrder(
    bookingId: string,
    dto: PreOrderItemsDto,
    actor: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    const booking = await this.menu.findBookingForItems(bookingId);
    if (!booking) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    if (actor.role === Role.CUSTOMER && booking.customerId !== actor.id) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    if (actor.role === Role.STAFF) {
      if (!actor.branchId) {
        throw new ForbiddenException(
          'Staff account is not assigned to a branch',
          { errorCode: 'STAFF_NO_BRANCH' },
        );
      }
      if (booking.branchId !== actor.branchId) {
        throw new NotFoundException('Booking not found', {
          errorCode: 'BOOKING_NOT_FOUND',
        });
      }
    }
    if (
      booking.status !== BookingStatus.PENDING_PAYMENT &&
      booking.status !== BookingStatus.CONFIRMED
    ) {
      throw new ConflictException(
        `Bookings in status ${booking.status} cannot be changed`,
        { errorCode: 'BOOKING_NOT_EDITABLE' },
      );
    }
    if (
      booking.status === BookingStatus.CONFIRMED &&
      booking.startsAt.getTime() <= Date.now()
    ) {
      throw new ConflictException(
        'This booking has already started and can no longer be changed',
        { errorCode: 'BOOKING_ALREADY_STARTED' },
      );
    }

    const ids = Array.from(new Set(dto.items.map((item) => item.menuItemId)));
    const menuItems = await this.menu.findManyByIds(ids);
    if (menuItems.length !== ids.length) {
      throw new NotFoundException('One or more menu items were not found', {
        errorCode: 'MENU_ITEM_NOT_FOUND',
      });
    }
    for (const item of menuItems) {
      if (item.branchId !== booking.branchId) {
        throw new BadRequestException(
          'Menu items must belong to the booking branch',
          { errorCode: 'MENU_ITEM_BRANCH_MISMATCH' },
        );
      }
      if (!item.isActive) {
        throw new BadRequestException(
          `Menu item "${item.name}" is not available`,
          { errorCode: 'MENU_ITEM_UNAVAILABLE' },
        );
      }
      if (!item.isAvailable) {
        throw new ConflictException(
          `Menu item "${item.name}" is out of stock`,
          { errorCode: 'MENU_ITEM_OUT_OF_STOCK' },
        );
      }
    }

    return this.menu.replaceBookingItems(
      bookingId,
      dto.items.map((item) => ({
        menuItemId: item.menuItemId,
        quantity: item.quantity,
        notes: item.notes?.trim() || null,
      })),
    );
  }
}
