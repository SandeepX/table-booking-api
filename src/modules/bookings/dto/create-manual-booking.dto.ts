import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const normalizeOptionalEmail = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

export const MANUAL_BOOKING_SOURCES = ['WALK_IN', 'PHONE'] as const;
export type ManualBookingSource = (typeof MANUAL_BOOKING_SOURCES)[number];

export class CreateManualBookingDto {
  @ApiProperty({ enum: MANUAL_BOOKING_SOURCES })
  @IsEnum(MANUAL_BOOKING_SOURCES)
  source!: ManualBookingSource;

  @ApiProperty({ example: 'Ram Shrestha', minLength: 2, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  guestName!: string;

  @ApiPropertyOptional({
    example: '+9779800000000',
    description: '7-15 digits with an optional leading +',
  })
  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'guestPhone must be 7-15 digits with an optional leading +',
  })
  guestPhone?: string | null;

  @ApiPropertyOptional({ example: 'ram@example.com' })
  @IsOptional()
  @Transform(normalizeOptionalEmail)
  @IsEmail({}, { message: 'guestEmail must be a valid email address' })
  @MaxLength(254)
  guestEmail?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optionally link the booking to an existing customer account',
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Table to reserve. Omit it to let the server auto-assign a table or joined tables for the party',
  })
  @IsOptional()
  @IsUUID()
  tableId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Branch for automatic table assignment; defaults to the main branch',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({ example: '2026-12-30T12:15:00.000Z', format: 'date-time' })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({ example: '2026-12-30T14:15:00.000Z', format: 'date-time' })
  @IsDateString()
  endsAt!: string;

  @ApiProperty({ example: 4, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  partySize!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ enum: ['en', 'ne'] })
  @IsOptional()
  @IsIn(['en', 'ne'])
  language?: 'en' | 'ne';
}
