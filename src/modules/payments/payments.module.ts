import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BookingsModule } from '../bookings/bookings.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentGatewayClient } from './payment-gateway.client';
import { PaymentsController } from './payments.controller';
import { PaymentsRepository } from './payments.repository';
import { PaymentsService } from './payments.service';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';

@Module({
  imports: [BookingsModule, NotificationsModule, AuditModule],
  controllers: [PaymentsController, RefundsController],
  providers: [
    PaymentsService,
    PaymentsRepository,
    PaymentGatewayClient,
    RefundsService,
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
