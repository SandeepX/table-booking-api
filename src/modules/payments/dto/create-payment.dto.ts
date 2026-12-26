import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { PaymentProvider } from '../../../generated/prisma/client';

export class CreatePaymentDto {
  @ApiProperty({
    enum: PaymentProvider,
    example: PaymentProvider.ESEWA,
    description: 'Payment gateway to initiate the booking deposit with',
  })
  @IsEnum(PaymentProvider)
  provider!: PaymentProvider;
}
