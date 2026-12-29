import { Module } from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [BranchesModule, ScheduleModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}
