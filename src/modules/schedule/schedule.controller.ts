import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Holiday, OpeningHour, Role } from '../../generated/prisma/client';
import {
  CreateHolidayDto,
  HolidayResponseDto,
  OpeningHourResponseDto,
  ScheduleResponseDto,
  UpdateHoursDto,
} from './dto/schedule.dto';
import { ScheduleService } from './schedule.service';

@ApiTags('Schedule')
@Controller('schedule')
export class ScheduleController {
  constructor(private readonly scheduleService: ScheduleService) {}

  @Public()
  @Get()
  @ApiQuery({ name: 'branchId', required: false, format: 'uuid' })
  @ApiOperation({
    summary: 'Get weekly opening hours and holidays in Nepal time (public)',
  })
  @ApiOkResponse({ type: ScheduleResponseDto })
  getSchedule(@Query('branchId') branchId?: string): Promise<{
    branchId: string;
    timezone: string;
    utcOffset: string;
    hours: OpeningHour[];
    holidays: Holiday[];
  }> {
    return this.scheduleService.getSchedule(branchId);
  }

  @Roles(Role.ADMIN)
  @Put('hours')
  @ApiQuery({ name: 'branchId', required: false, format: 'uuid' })
  @ApiOperation({ summary: 'Replace weekly opening hours for a branch (admin)' })
  @ApiOkResponse({ type: [OpeningHourResponseDto] })
  @ApiBadRequestResponse()
  updateHours(
    @Body() dto: UpdateHoursDto,
    @Query('branchId') branchId?: string,
  ): Promise<OpeningHour[]> {
    return this.scheduleService.updateHours(dto.hours, branchId);
  }

  @Roles(Role.ADMIN)
  @Post('holidays')
  @ApiQuery({ name: 'branchId', required: false, format: 'uuid' })
  @ApiOperation({
    summary: 'Add a holiday closure or special-hours date for a branch (admin)',
  })
  @ApiCreatedResponse({ type: HolidayResponseDto })
  @ApiBadRequestResponse()
  createHoliday(
    @Body() dto: CreateHolidayDto,
    @Query('branchId') branchId?: string,
  ): Promise<Holiday> {
    return this.scheduleService.createHoliday(dto, branchId);
  }

  @Roles(Role.ADMIN)
  @Delete('holidays/:date')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiQuery({ name: 'branchId', required: false, format: 'uuid' })
  @ApiOperation({ summary: 'Remove a holiday or special-hours date (admin)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  async deleteHoliday(
    @Param('date') date: string,
    @Query('branchId') branchId?: string,
  ): Promise<void> {
    await this.scheduleService.deleteHoliday(date, branchId);
  }
}
