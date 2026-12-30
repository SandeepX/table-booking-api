import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { BranchesModule } from '../branches/branches.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { TablesModule } from '../tables/tables.module';
import { UsersModule } from '../users/users.module';
import { WaitlistModule } from '../waitlist/waitlist.module';
import { BookingsController } from './bookings.controller';
import { BookingsRepository } from './bookings.repository';
import { BookingsService } from './bookings.service';
import { NoShowService } from './no-show.service';

@Module({
  imports: [
    BranchesModule,
    TablesModule,
    ScheduleModule,
    NotificationsModule,
    UsersModule,
    WaitlistModule,
    AuditModule,
    PromotionsModule,
  ],
  controllers: [BookingsController],
  providers: [BookingsService, BookingsRepository, NoShowService],
  exports: [BookingsRepository, BookingsService],
})
export class BookingsModule {}
