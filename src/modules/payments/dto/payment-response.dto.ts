import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
} from '../../../generated/prisma/client';

export class PaymentBookingTableDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'T1' })
  name!: string;
}

export class PaymentBookingSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiProperty({ enum: BookingStatus, example: BookingStatus.PENDING_PAYMENT })
  status!: BookingStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  startsAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  endsAt!: Date;

  @ApiProperty({ example: 100000 })
  depositAmountPaisa!: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  paymentDueAt!: Date | null;

  @ApiProperty({ type: PaymentBookingTableDto })
  table!: PaymentBookingTableDto;
}

export class PaymentResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  bookingId!: string;

  @ApiProperty({ enum: PaymentProvider, example: PaymentProvider.ESEWA })
  provider!: PaymentProvider;

  @ApiProperty({ enum: PaymentStatus, example: PaymentStatus.INITIATED })
  status!: PaymentStatus;

  @ApiProperty({ example: 100000, description: 'Amount in paisa' })
  amountPaisa!: number;

  @ApiProperty({
    nullable: true,
    description: 'eSewa transaction_uuid (payment id) or Khalti pidx',
  })
  providerRef!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'eSewa form action URL or Khalti hosted payment URL',
  })
  providerPaymentUrl!: string | null;

  @ApiProperty({
    nullable: true,
    description: 'Gateway transaction reference (eSewa ref_id / Khalti transaction_id)',
  })
  providerTransactionId!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  expiresAt!: Date | null;

  @ApiProperty({ nullable: true })
  failureReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: Date | null;

  @ApiProperty({
    enum: RefundStatus,
    example: RefundStatus.NONE,
    description:
      'NONE = not cancelled; PENDING = eligible full refund awaiting manual gateway processing; NOT_ELIGIBLE = cancelled inside the refund cutoff; REFUNDED = gateway refund confirmed by staff',
  })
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

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;

  @ApiProperty({ type: PaymentBookingSummaryDto })
  booking!: PaymentBookingSummaryDto;
}

export class PaymentNextActionDto {
  @ApiProperty({
    enum: ['GET', 'POST'],
    example: 'POST',
    description:
      'POST: auto-submit an HTML form with `fields` to `url` (eSewa). GET: redirect the browser to `url` (Khalti).',
  })
  method!: 'GET' | 'POST';

  @ApiProperty({ example: 'https://rc-epay.esewa.com.np/api/epay/main/v2/form' })
  url!: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: {
      amount: '1000',
      total_amount: '1000',
      transaction_uuid: '9f1c...',
      product_code: 'EPAYTEST',
      signature: '...',
    },
    description: 'Present for POST redirects (eSewa signed form fields)',
  })
  fields?: Record<string, string>;
}

export class InitiatePaymentResponseDto extends PaymentResponseDto {
  @ApiProperty({ type: PaymentNextActionDto })
  nextAction!: PaymentNextActionDto;
}
