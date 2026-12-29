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
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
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
  @ApiOperation({
    summary: 'Get weekly opening hours and holidays in Nepal time (public)',
  })
  @ApiOkResponse({ type: ScheduleResponseDto })
  getSchedule(): Promise<{
    timezone: string;
    utcOffset: string;
    hours: OpeningHour[];
    holidays: Holiday[];
  }> {
    return this.scheduleService.getSchedule();
  }

  @Roles(Role.ADMIN)
  @Put('hours')
  @ApiOperation({ summary: 'Replace weekly opening hours (admin)' })
  @ApiOkResponse({ type: [OpeningHourResponseDto] })
  @ApiBadRequestResponse()
  updateHours(
    @Body() dto: UpdateHoursDto,
  ): Promise<OpeningHour[]> {
    return this.scheduleService.updateHours(dto.hours);
  }

  @Roles(Role.ADMIN)
  @Post('holidays')
  @ApiOperation({
    summary: 'Add a holiday closure or special-hours date (admin)',
  })
  @ApiCreatedResponse({ type: HolidayResponseDto })
  @ApiBadRequestResponse()
  createHoliday(@Body() dto: CreateHolidayDto): Promise<Holiday> {
    return this.scheduleService.createHoliday(dto);
  }

  @Roles(Role.ADMIN)
  @Delete('holidays/:date')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a holiday or special-hours date (admin)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  async deleteHoliday(
    @Param('date') date: string,
  ): Promise<void> {
    await this.scheduleService.deleteHoliday(date);
  }
}
