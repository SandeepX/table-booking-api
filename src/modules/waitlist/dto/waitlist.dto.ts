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
import { WaitlistStatus } from '../../../generated/prisma/client';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export class CreateWaitlistDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Branch to wait for; defaults to the main branch',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({ example: 4, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  partySize!: number;

  @ApiProperty({
    example: '2026-12-30T18:00:00.000Z',
    format: 'date-time',
    description: 'Preferred start time (must be in the future)',
  })
  @IsDateString()
  startsAt!: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Preferred end time; defaults to 2 hours after startsAt',
  })
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Guest name for staff-created entries without an account',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  guestName?: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'guestPhone must be 7-15 digits with an optional leading +',
  })
  guestPhone?: string | null;

  @ApiPropertyOptional({ format: 'email' })
  @IsOptional()
  @Transform(trimOptional)
  @IsEmail()
  @MaxLength(254)
  guestEmail?: string | null;

  @ApiPropertyOptional({ enum: ['en', 'ne'] })
  @IsOptional()
  @IsIn(['en', 'ne'])
  language?: 'en' | 'ne';
}

export class ListWaitlistQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: WaitlistStatus })
  @IsOptional()
  @IsEnum(WaitlistStatus)
  status?: WaitlistStatus;

  @ApiPropertyOptional({ example: '2026-12-30' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

export const WAITLIST_STAFF_STATUSES = ['NOTIFIED', 'SEATED', 'CANCELLED'] as const;
export type WaitlistStaffStatus = (typeof WAITLIST_STAFF_STATUSES)[number];

export class UpdateWaitlistStatusDto {
  @ApiProperty({ enum: WAITLIST_STAFF_STATUSES })
  @IsEnum(WAITLIST_STAFF_STATUSES)
  status!: WaitlistStaffStatus;
}

export class WaitlistEntryResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiProperty({ nullable: true })
  guestName!: string | null;

  @ApiProperty({ nullable: true })
  guestPhone!: string | null;

  @ApiProperty({ nullable: true })
  guestEmail!: string | null;

  @ApiProperty()
  partySize!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  startsAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  endsAt!: Date;

  @ApiProperty({ enum: WaitlistStatus })
  status!: WaitlistStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  notifiedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}
