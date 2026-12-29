import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Prisma, Review } from '../../generated/prisma/client';

export const REVIEW_INCLUDE = {
  customer: { select: { id: true, name: true } },
  booking: {
    select: {
      id: true,
      startsAt: true,
      table: {
        select: { id: true, name: true, branchId: true },
      },
    },
  },
} satisfies Prisma.ReviewInclude;

export type ReviewWithRelations = Prisma.ReviewGetPayload<{
  include: typeof REVIEW_INCLUDE;
}>;

export interface ListReviewsParams {
  skip: number;
  take: number;
  branchId?: string;
}

@Injectable()
export class ReviewsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findBooking(id: string): Promise<{
    id: string;
    customerId: string | null;
    status: string;
    branchId: string;
  } | null> {
    return this.prisma.booking
      .findUnique({
        where: { id },
        select: {
          id: true,
          customerId: true,
          status: true,
          table: { select: { branchId: true } },
        },
      })
      .then((booking) =>
        booking
          ? {
              id: booking.id,
              customerId: booking.customerId,
              status: booking.status,
              branchId: booking.table.branchId,
            }
          : null,
      );
  }

  findByBookingId(bookingId: string): Promise<Review | null> {
    return this.prisma.review.findUnique({ where: { bookingId } });
  }

  create(data: {
    bookingId: string;
    customerId: string;
    rating: number;
    comment: string | null;
  }): Promise<ReviewWithRelations> {
    return this.prisma.review.create({
      data,
      include: REVIEW_INCLUDE,
    });
  }

  async list(params: ListReviewsParams): Promise<{
    reviews: ReviewWithRelations[];
    total: number;
    averageRating: number | null;
  }> {
    const where: Prisma.ReviewWhereInput = params.branchId
      ? { booking: { table: { branchId: params.branchId } } }
      : {};
    const [reviews, total, aggregate] = await this.prisma.$transaction([
      this.prisma.review.findMany({
        where,
        include: REVIEW_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: params.skip,
        take: params.take,
      }),
      this.prisma.review.count({ where }),
      this.prisma.review.aggregate({
        where,
        _avg: { rating: true },
      }),
    ]);
    return {
      reviews,
      total,
      averageRating: aggregate._avg.rating,
    };
  }
}
