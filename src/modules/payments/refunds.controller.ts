import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { Role } from '../../generated/prisma/client';
import { CompleteRefundDto } from './dto/complete-refund.dto';
import { ListRefundsQueryDto } from './dto/refund-query.dto';
import {
  PaginatedRefundsResponseDto,
  RefundQueueItemDto,
} from './dto/refund-response.dto';
import { RefundsService } from './refunds.service';

@ApiTags('Refunds')
@ApiBearerAuth()
@Roles(Role.STAFF, Role.ADMIN)
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  @Get()
  @ApiOperation({
    summary:
      'List cancelled-payment refunds (staff/admin): PENDING, REFUNDED, NOT_ELIGIBLE or ALL',
    description:
      'A full refund is marked PENDING when a paid booking is cancelled at least REFUND_CUTOFF_HOURS before startsAt; otherwise NOT_ELIGIBLE.',
  })
  @ApiOkResponse({ type: PaginatedRefundsResponseDto })
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  list(@Query() query: ListRefundsQueryDto) {
    return this.refunds.list(query);
  }

  @Post(':paymentId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Record that a PENDING refund was processed manually at the gateway (staff/admin)',
  })
  @ApiParam({ name: 'paymentId', format: 'uuid' })
  @ApiOkResponse({ type: RefundQueueItemDto })
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  complete(
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
    @Body() dto: CompleteRefundDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.refunds.complete(paymentId, dto, user);
  }
}
