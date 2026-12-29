import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Holiday, OpeningHour } from '../../../generated/prisma/client';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class OpeningHourDto {
  @ApiProperty({ minimum: 0, maximum: 6, description: '0 = Sunday ... 6 = Saturday' })
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

  @ApiProperty({ example: 660, description: 'Minutes after NPT midnight (11:00)' })
  @IsInt()
  @Min(0)
  @Max(1439)
  openMinute!: number;

  @ApiProperty({ example: 1320, description: 'Minutes after NPT midnight (22:00)' })
  @IsInt()
  @Min(1)
  @Max(1440)
  closeMinute!: number;

  @ApiProperty({ default: false })
  @IsBoolean()
  isClosed!: boolean;
}

export class UpdateHoursDto {
  @ApiProperty({ type: [OpeningHourDto], description: 'All seven weekdays' })
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => OpeningHourDto)
  hours!: OpeningHourDto[];
}

export class CreateHolidayDto {
  @ApiProperty({ example: '2026-12-31', description: 'NPT calendar date (YYYY-MM-DD)' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date!: string;

  @ApiProperty({ example: 'New Year\'s Eve', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Min(2)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ default: true, description: 'True for a full-day closure' })
  @IsBoolean()
  isClosed!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: 1080,
    description: 'Special opening minute when isClosed is false',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  openMinute?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 1200,
    description: 'Special closing minute when isClosed is false',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  closeMinute?: number | null;
}

export class OpeningHourResponseDto {
  @ApiProperty()
  dayOfWeek!: number;

  @ApiProperty()
  openMinute!: number;

  @ApiProperty()
  closeMinute!: number;

  @ApiProperty()
  isClosed!: boolean;

  static from(row: OpeningHour): OpeningHourResponseDto {
    return {
      dayOfWeek: row.dayOfWeek,
      openMinute: row.openMinute,
      closeMinute: row.closeMinute,
      isClosed: row.isClosed,
    };
  }
}

export class HolidayResponseDto {
  @ApiProperty()
  date!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  isClosed!: boolean;

  @ApiProperty({ nullable: true })
  openMinute!: number | null;

  @ApiProperty({ nullable: true })
  closeMinute!: number | null;

  static from(row: Holiday): HolidayResponseDto {
    return {
      date: row.date,
      name: row.name,
      isClosed: row.isClosed,
      openMinute: row.openMinute,
      closeMinute: row.closeMinute,
    };
  }
}

export class ScheduleResponseDto {
  @ApiProperty({ example: 'Asia/Kathmandu' })
  timezone!: string;

  @ApiProperty({ example: '+05:45' })
  utcOffset!: string;

  @ApiProperty({ type: [OpeningHourResponseDto] })
  hours!: OpeningHourResponseDto[];

  @ApiProperty({ type: [HolidayResponseDto] })
  holidays!: HolidayResponseDto[];
}
