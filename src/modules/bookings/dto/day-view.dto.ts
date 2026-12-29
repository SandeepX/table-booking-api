import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { BookingWithRelations } from '../bookings.repository';
import { BookingResponseDto } from './booking-response.dto';

export class DayViewQueryDto {
  @ApiProperty({ example: '2026-12-30', description: 'NPT calendar date (YYYY-MM-DD)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Branch to show; defaults to the main branch',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class DayWindowDto {
  @ApiProperty({ example: '2026-12-30' })
  date!: string;

  @ApiProperty()
  isClosed!: boolean;

  @ApiProperty({ nullable: true, example: 660, description: 'Minutes after NPT midnight' })
  openMinute!: number | null;

  @ApiProperty({ nullable: true, example: 1320, description: 'Minutes after NPT midnight' })
  closeMinute!: number | null;

  @ApiProperty({ example: 'Wednesday' })
  label!: string;

  @ApiProperty({ nullable: true })
  holidayName!: string | null;
}

export class DayTableTimelineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'T1' })
  name!: string;

  @ApiProperty({ example: 4 })
  capacity!: number;

  @ApiProperty({ nullable: true, example: 'Window' })
  area!: string | null;

  @ApiProperty({ type: [BookingResponseDto] })
  bookings!: BookingWithRelations[];
}

export class DayViewResponseDto {
  @ApiProperty({ example: '2026-12-30' })
  date!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty({ example: 'Asia/Kathmandu' })
  timezone!: string;

  @ApiProperty({ type: DayWindowDto })
  window!: DayWindowDto;

  @ApiProperty({ type: [DayTableTimelineDto] })
  tables!: DayTableTimelineDto[];
}
