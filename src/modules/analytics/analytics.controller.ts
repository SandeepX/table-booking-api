import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../generated/prisma/client';
import {
  AnalyticsQueryDto,
  AnalyticsSummaryResponseDto,
} from './dto/analytics.dto';
import { AnalyticsService, AnalyticsSummary } from './analytics.service';

@ApiTags('Analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('summary')
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary:
      'Dashboard summary: occupancy, no-show rate, revenue, reviews and waitlist (staff/admin)',
  })
  @ApiOkResponse({ type: AnalyticsSummaryResponseDto })
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  summary(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AnalyticsSummary> {
    return this.analyticsService.summary(query, user);
  }
}
