import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  BOOKING_INCLUDE,
  BookingWithRelations,
} from '../../common/prisma/booking-include';
import {
  BookingStatus,
  MenuItem,
  Prisma,
} from '../../generated/prisma/client';

export type MenuItemWithImage = MenuItem & { imageUrl: string | null };


export interface CreateMenuItemData {
  branchId: string;
  name: string;
  description: string | null;
  category: string;
  pricePaisa: number;
}

export interface UpdateMenuItemData {
  name?: string;
  description?: string | null;
  category?: string;
  pricePaisa?: number;
  isAvailable?: boolean;
  isActive?: boolean;
  imageKey?: string | null;
}

export interface ReplaceBookingItemInput {
  menuItemId: string;
  quantity: number;
  notes: string | null;
}

@Injectable()
export class MenuRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(params: {
    branchId: string;
    category?: string;
    includeInactive?: boolean;
  }): Promise<MenuItem[]> {
    return this.prisma.menuItem.findMany({
      where: {
        branchId: params.branchId,
        ...(params.includeInactive ? {} : { isActive: true }),
        ...(params.category
          ? { category: { equals: params.category, mode: 'insensitive' } }
          : {}),
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  findById(id: string): Promise<MenuItem | null> {
    return this.prisma.menuItem.findUnique({ where: { id } });
  }

  findManyByIds(ids: string[]): Promise<MenuItem[]> {
    return this.prisma.menuItem.findMany({ where: { id: { in: ids } } });
  }

  create(data: CreateMenuItemData): Promise<MenuItem> {
    return this.prisma.menuItem.create({ data });
  }

  update(id: string, data: UpdateMenuItemData): Promise<MenuItem> {
    return this.prisma.menuItem.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined
          ? { description: data.description }
          : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.pricePaisa !== undefined
          ? { pricePaisa: data.pricePaisa }
          : {}),
        ...(data.isAvailable !== undefined
          ? { isAvailable: data.isAvailable }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...(data.imageKey !== undefined ? { imageKey: data.imageKey } : {}),
      } as Prisma.MenuItemUpdateInput,
    });
  }

  findBookingForItems(bookingId: string): Promise<{
    id: string;
    customerId: string | null;
    status: BookingStatus;
    startsAt: Date;
    branchId: string;
  } | null> {
    return this.prisma.booking
      .findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          customerId: true,
          status: true,
          startsAt: true,
          table: { select: { branchId: true } },
        },
      })
      .then((booking) =>
        booking
          ? {
              id: booking.id,
              customerId: booking.customerId,
              status: booking.status,
              startsAt: booking.startsAt,
              branchId: booking.table.branchId,
            }
          : null,
      );
  }

  async replaceBookingItems(
    bookingId: string,
    items: ReplaceBookingItemInput[],
  ): Promise<BookingWithRelations> {
    return this.prisma.$transaction(async (tx) => {
      await tx.bookingItem.deleteMany({ where: { bookingId } });
      if (items.length > 0) {
        const menuItems = await tx.menuItem.findMany({
          where: { id: { in: items.map((item) => item.menuItemId) } },
        });
        const priceById = new Map(
          menuItems.map((item) => [item.id, item.pricePaisa]),
        );
        await tx.bookingItem.createMany({
          data: items.map((item) => ({
            bookingId,
            menuItemId: item.menuItemId,
            quantity: item.quantity,
            unitPricePaisa: priceById.get(item.menuItemId) ?? 0,
            notes: item.notes,
          })),
        });
      }
      return tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: BOOKING_INCLUDE,
      });
    });
  }
}
