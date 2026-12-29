import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  CreateReviewDto,
  ListReviewsQueryDto,
  ReviewResponseDto,
} from './dto/review.dto';
import { ReviewWithRelations } from './reviews.repository';
import { ReviewsService } from './reviews.service';

@ApiTags('Reviews')
@Controller()
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Post('bookings/:id/review')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Review your own completed booking (1-5 stars)' })
  @ApiCreatedResponse({ type: ReviewResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateReviewDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ReviewWithRelations> {
    return this.reviewsService.create(id, dto, user);
  }

  @Public()
  @Get('reviews')
  @ApiOperation({ summary: 'List customer reviews with the average rating (public)' })
  @ApiOkResponse({ type: [ReviewResponseDto] })
  list(@Query() query: ListReviewsQueryDto) {
    return this.reviewsService.list(query);
  }
}
