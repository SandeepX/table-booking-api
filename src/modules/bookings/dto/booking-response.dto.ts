import { ApiProperty } from '@nestjs/swagger';
import {
  BookingSource,
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
} from '../../../generated/prisma/client';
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

  @ApiProperty({ nullable: true, example: '+9779800000000' })
  phone!: string | null;
}

export class BookingPaymentSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: PaymentProvider })
  provider!: PaymentProvider;

  @ApiProperty({ enum: PaymentStatus })
  status!: PaymentStatus;

  @ApiProperty({ example: 100000, description: 'Amount in paisa' })
  amountPaisa!: number;

  @ApiProperty({ enum: RefundStatus })
  refundStatus!: RefundStatus;

  @ApiProperty({ nullable: true, description: 'Refund amount in paisa' })
  refundAmountPaisa!: number | null;

  @ApiProperty({ nullable: true })
  refundReference!: string | null;

  @ApiProperty({ nullable: true })
  refundNote!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  refundedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: Date | null;
}

export class BookingResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiProperty({ type: BookingCustomerSummaryDto, nullable: true })
  customer!: BookingCustomerSummaryDto | null;

  @ApiProperty({ enum: BookingSource, example: BookingSource.ONLINE })
  source!: BookingSource;

  @ApiProperty({ nullable: true, maxLength: 100 })
  guestName!: string | null;

  @ApiProperty({ nullable: true, maxLength: 20 })
  guestPhone!: string | null;

  @ApiProperty({ nullable: true, maxLength: 254 })
  guestEmail!: string | null;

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
  checkedInAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  seatedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({ type: [BookingPaymentSummaryDto] })
  payments!: BookingPaymentSummaryDto[];
}

export class PaginatedBookingsResponseDto {
  @ApiProperty({ type: [BookingResponseDto] })
  data!: BookingResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
