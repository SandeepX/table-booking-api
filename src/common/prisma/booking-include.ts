import { Prisma } from '../../generated/prisma/client';

export const BOOKING_INCLUDE = {
  table: { select: { id: true, name: true, capacity: true, area: true } },
  customer: { select: { id: true, name: true, email: true, phone: true } },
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
