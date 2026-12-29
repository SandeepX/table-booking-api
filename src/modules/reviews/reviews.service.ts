import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  buildPaginatedResult,
  getPaginationParams,
} from '../../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { BookingStatus } from '../../generated/prisma/client';
import { CreateReviewDto, ListReviewsQueryDto } from './dto/review.dto';
import {
  REVIEW_INCLUDE,
  ReviewWithRelations,
  ReviewsRepository,
} from './reviews.repository';

@Injectable()
export class ReviewsService {
  constructor(private readonly reviews: ReviewsRepository) {}

  /** Adds one review to the customer's own completed booking. */
  async create(
    bookingId: string,
    dto: CreateReviewDto,
    actor: AuthenticatedUser,
  ): Promise<ReviewWithRelations> {
    const booking = await this.reviews.findBooking(bookingId);
    if (!booking || booking.customerId !== actor.id) {
      throw new NotFoundException('Booking not found', {
        errorCode: 'BOOKING_NOT_FOUND',
      });
    }
    if (booking.status !== BookingStatus.COMPLETED) {
      throw new ConflictException(
        'Only completed bookings can be reviewed',
        { errorCode: 'BOOKING_NOT_COMPLETED' },
      );
    }
    if (await this.reviews.findByBookingId(bookingId)) {
      throw new ConflictException('This booking already has a review', {
        errorCode: 'REVIEW_ALREADY_EXISTS',
      });
    }
    return this.reviews.create({
      bookingId,
      customerId: actor.id,
      rating: dto.rating,
      comment: dto.comment ?? null,
    });
  }

  async list(query: ListReviewsQueryDto): Promise<{
    data: ReviewWithRelations[];
    meta: {
      total: number;
      page: number;
      limit: number;
      totalPages: number;
      hasNextPage: boolean;
      hasPreviousPage: boolean;
    };
    averageRating: number | null;
  }> {
    const { page, limit, skip, take } = getPaginationParams(query);
    const { reviews, total, averageRating } = await this.reviews.list({
      skip,
      take,
      branchId: query.branchId,
    });
    const paginated = buildPaginatedResult(reviews, total, page, limit);
    return {
      ...paginated,
      averageRating:
        averageRating === null ? null : Math.round(averageRating * 10) / 10,
    };
  }
}

export { REVIEW_INCLUDE };
