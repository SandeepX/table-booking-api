import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class TableAvailabilityQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Branch to search; defaults to the main branch',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({
    example: '2026-12-30T18:00:00.000Z',
    format: 'date-time',
    description: 'Requested booking start (ISO 8601, must be in the future)',
  })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({
    example: '2026-12-30T20:00:00.000Z',
    format: 'date-time',
    description:
      'Requested booking end (ISO 8601, after startsAt, 30 min to 12 h window)',
  })
  @IsDateString()
  endsAt!: string;

  @ApiProperty({ example: 4, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  partySize!: number;

  @ApiPropertyOptional({
    description: 'Restrict availability to a specific area',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  area?: string;
}
