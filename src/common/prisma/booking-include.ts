import { Prisma } from '../../generated/prisma/client';

export const BOOKING_INCLUDE = {
  table: {
    select: { id: true, name: true, capacity: true, area: true, branchId: true },
  },
  joinedTables: {
    select: {
      table: { select: { id: true, name: true, capacity: true, area: true } },
    },
  },
  customer: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      noShowCount: true,
      preferredLanguage: true,
    },
  },
  promoCode: {
    select: { id: true, code: true, discountPercent: true },
  },
  specialEvent: {
    select: { id: true, name: true, startDate: true, endDate: true },
  },
  items: {
    select: {
      id: true,
      menuItemId: true,
      quantity: true,
      unitPricePaisa: true,
      notes: true,
      menuItem: {
        select: { id: true, name: true, category: true, pricePaisa: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
  review: {
    select: { id: true, rating: true, comment: true, createdAt: true },
  },
  payments: {
    select: {
      id: true,
      provider: true,
      status: true,
      amountPaisa: true,
      refundStatus: true,
      refundAmountPaisa: true,
      refundReference: true,
      refundNote: true,
      refundedAt: true,
      createdAt: true,
      verifiedAt: true,
    },
    orderBy: { createdAt: 'desc' },
  },
} satisfies Prisma.BookingInclude;

export type BookingWithRelations = Prisma.BookingGetPayload<{
  include: typeof BOOKING_INCLUDE;
}>;
