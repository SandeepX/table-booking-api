import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsUUID, Matches } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AnalyticsQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Start date in Nepal time (YYYY-MM-DD); defaults to 30 days ago',
  })
  @IsOptional()
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-29',
    description: 'End date in Nepal time (YYYY-MM-DD); defaults to today',
  })
  @IsOptional()
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Branch to analyze; defaults to the main branch',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class AnalyticsSummaryResponseDto {
  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty({ example: '2026-12-01' })
  from!: string;

  @ApiProperty({ example: '2026-12-29' })
  to!: string;

  @ApiProperty()
  totalBookings!: number;

  @ApiProperty()
  confirmedBookings!: number;

  @ApiProperty()
  completedBookings!: number;

  @ApiProperty()
  cancelledBookings!: number;

  @ApiProperty()
  expiredBookings!: number;

  @ApiProperty()
  noShowBookings!: number;

  @ApiProperty({ example: 0.12, description: 'No-shows / (completed + no-shows)' })
  noShowRate!: number;

  @ApiProperty({ example: 0.42, description: 'Booked table-minutes / open table-minutes' })
  occupancyRate!: number;

  @ApiProperty({ description: 'Paid deposits in paisa' })
  paidPaisa!: number;

  @ApiProperty({ description: 'Processed refunds in paisa' })
  refundedPaisa!: number;

  @ApiProperty({ description: 'Paid minus refunded, in paisa' })
  netRevenuePaisa!: number;

  @ApiProperty({ nullable: true })
  averageRating!: number | null;

  @ApiProperty()
  reviewCount!: number;

  @ApiProperty()
  waitlistJoined!: number;

  @ApiProperty()
  waitlistNotified!: number;

  @ApiProperty()
  waitlistSeated!: number;
}
