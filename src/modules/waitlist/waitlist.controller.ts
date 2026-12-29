import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { Role } from '../../generated/prisma/client';
import {
  CreateWaitlistDto,
  ListWaitlistQueryDto,
  UpdateWaitlistStatusDto,
  WaitlistEntryResponseDto,
} from './dto/waitlist.dto';
import { WaitlistEntryWithRelations } from './waitlist.repository';
import { WaitlistService } from './waitlist.service';

@ApiTags('Waitlist')
@ApiBearerAuth()
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlistService: WaitlistService) {}

  @Post()
  @ApiOperation({
    summary:
      'Join the waitlist for a time window; the guest is emailed when a matching slot opens',
  })
  @ApiCreatedResponse({ type: WaitlistEntryResponseDto })
  @ApiBadRequestResponse()
  create(
    @Body() dto: CreateWaitlistDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    return this.waitlistService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List waitlist entries; customers see only their own, staff see all',
  })
  @ApiOkResponse({ type: [WaitlistEntryResponseDto] })
  list(
    @Query() query: ListWaitlistQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations[]> {
    return this.waitlistService.list(query, user);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel your own waitlist entry (or any for staff)' })
  @ApiOkResponse({ type: WaitlistEntryResponseDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    return this.waitlistService.cancel(id, user);
  }

  @Patch(':id/status')
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({ summary: 'Update waitlist status: notified, seated or cancelled (staff/admin)' })
  @ApiOkResponse({ type: WaitlistEntryResponseDto })
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWaitlistStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WaitlistEntryWithRelations> {
    return this.waitlistService.updateStatus(id, dto, user);
  }
}
