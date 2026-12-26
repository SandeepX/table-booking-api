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
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimNotes = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export class CreateBookingDto {
  @ApiProperty({ format: 'uuid', description: 'Table to reserve' })
  @IsUUID()
  tableId!: string;

  @ApiProperty({
    example: '2026-12-30T18:00:00.000Z',
    format: 'date-time',
    description: 'Reservation start (ISO 8601, in the future)',
  })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({
    example: '2026-12-30T20:00:00.000Z',
    format: 'date-time',
    description: 'Reservation end (after startsAt, 30 min to MAX_BOOKING_DURATION_MINUTES)',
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
    example: 'Window seat, celebrating a birthday',
    maxLength: 500,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimNotes)
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}
