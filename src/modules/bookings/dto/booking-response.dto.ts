import { ApiProperty } from '@nestjs/swagger';
import { BookingStatus } from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../../common/dto/pagination-meta.dto';

export class BookingTableSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'T1' })
  name!: string;

  @ApiProperty({ example: 4 })
  capacity!: number;

  @ApiProperty({ nullable: true, example: 'Window' })
  area!: string | null;
}

export class BookingCustomerSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Sandeep Pant' })
  name!: string;

  @ApiProperty({ example: 'customer@example.com' })
  email!: string;
}

export class BookingResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  customerId!: string;

  @ApiProperty({ type: BookingCustomerSummaryDto })
  customer!: BookingCustomerSummaryDto;

  @ApiProperty({ format: 'uuid' })
  tableId!: string;

  @ApiProperty({ type: BookingTableSummaryDto })
  table!: BookingTableSummaryDto;

  @ApiProperty({ type: String, format: 'date-time' })
  startsAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  endsAt!: Date;

  @ApiProperty({ example: 4 })
  partySize!: number;

  @ApiProperty({ enum: BookingStatus, example: BookingStatus.PENDING_PAYMENT })
  status!: BookingStatus;

  @ApiProperty({
    example: 200000,
    description: 'Deposit in paisa (server-computed: partySize × per-seat deposit)',
  })
  depositAmountPaisa!: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Unpaid holds expire at this time and release the table',
  })
  paymentDueAt!: Date | null;

  @ApiProperty({ nullable: true, maxLength: 500 })
  notes!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: Date | null;

  @ApiProperty({ format: 'uuid', nullable: true })
  cancelledById!: string | null;

  @ApiProperty({ nullable: true, maxLength: 300 })
  cancellationReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class PaginatedBookingsResponseDto {
  @ApiProperty({ type: [BookingResponseDto] })
  data!: BookingResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
