import { Module } from '@nestjs/common';
import { ScheduleModule } from '../schedule/schedule.module';
import { TablesController } from './tables.controller';
import { TablesRepository } from './tables.repository';
import { TablesService } from './tables.service';

@Module({
  imports: [ScheduleModule],
  controllers: [TablesController],
  providers: [TablesService, TablesRepository],
  exports: [TablesRepository],
})
export class TablesModule {}
