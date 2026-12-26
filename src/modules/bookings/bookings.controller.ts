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
import { PaginatedResult } from '../../common/dto/pagination-query.dto';
import { Role } from '../../generated/prisma/client';
import {
  BookingResponseDto,
  PaginatedBookingsResponseDto,
} from './dto/booking-response.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { ListBookingsQueryDto } from './dto/list-bookings-query.dto';
import { UpdateBookingStatusDto } from './dto/update-booking-status.dto';
import { BookingWithRelations } from './bookings.repository';
import { BookingsService } from './bookings.service';

@ApiTags('Bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post()
  @ApiOperation({
    summary:
      'Create a PENDING_PAYMENT booking for the authenticated user (server-computed deposit + payment hold)',
  })
  @ApiCreatedResponse({ type: BookingResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  create(
    @Body() dto: CreateBookingDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    return this.bookingsService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary:
      'List bookings; customers see only their own, staff/admin see all with filters',
  })
  @ApiOkResponse({ type: PaginatedBookingsResponseDto })
  @ApiBadRequestResponse()
  list(
    @Query() query: ListBookingsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedResult<BookingWithRelations>> {
    return this.bookingsService.list(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a booking by id (own booking or any for staff/admin)',
  })
  @ApiOkResponse({ type: BookingResponseDto })
  @ApiNotFoundResponse()
  getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    return this.bookingsService.getById(id, user);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cancel a booking (own booking while not started, or any active booking for staff/admin)',
  })
  @ApiOkResponse({ type: BookingResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelBookingDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    return this.bookingsService.cancel(id, dto, user);
  }

  @Patch(':id/status')
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary:
      'Mark a CONFIRMED booking as COMPLETED or NO_SHOW (staff/admin)',
  })
  @ApiOkResponse({ type: BookingResponseDto })
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBookingStatusDto,
  ): Promise<BookingWithRelations> {
    return this.bookingsService.updateStatus(id, dto);
  }
}
