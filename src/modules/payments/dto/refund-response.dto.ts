import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
} from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../../common/dto/pagination-meta.dto';

export class RefundCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Sandeep Pant' })
  name!: string;

  @ApiProperty({ example: 'customer@example.com' })
  email!: string;

  @ApiProperty({ nullable: true })
  phone!: string | null;
}

export class RefundBookingDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: BookingStatus })
  status!: BookingStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  startsAt!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: Date | null;

  @ApiProperty({ nullable: true, maxLength: 300 })
  cancellationReason!: string | null;

  @ApiProperty({ type: RefundCustomerDto })
  customer!: RefundCustomerDto;

  @ApiProperty({
    description: 'Table being booked',
    example: { id: 'uuid', name: 'T1' },
  })
  table!: { id: string; name: string };
}

export class RefundActorDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Staff Member' })
  name!: string;
}

export class RefundQueueItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty({ enum: PaymentProvider })
  provider!: PaymentProvider;

  @ApiProperty({ enum: PaymentStatus })
  status!: PaymentStatus;

  @ApiProperty({ example: 100000, description: 'Original amount in paisa' })
  amountPaisa!: number;

  @ApiProperty({ nullable: true, description: 'Gateway transaction reference' })
  providerTransactionId!: string | null;

  @ApiProperty({ enum: RefundStatus })
  refundStatus!: RefundStatus;

  @ApiProperty({ nullable: true, description: 'Refund amount in paisa' })
  refundAmountPaisa!: number | null;

  @ApiPropertyOptional({ nullable: true })
  refundReference!: string | null;

  @ApiPropertyOptional({ nullable: true })
  refundNote!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  refundedAt!: Date | null;

  @ApiProperty({ type: RefundActorDto, nullable: true })
  refundedBy!: RefundActorDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: RefundBookingDto })
  booking!: RefundBookingDto;
}

export class PaginatedRefundsResponseDto {
  @ApiProperty({ type: [RefundQueueItemDto] })
  data!: RefundQueueItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
