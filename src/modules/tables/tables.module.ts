import { Module } from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { TablesController } from './tables.controller';
import { TablesRepository } from './tables.repository';
import { TablesService } from './tables.service';

@Module({
  imports: [ScheduleModule, BranchesModule],
  controllers: [TablesController],
  providers: [TablesService, TablesRepository],
  exports: [TablesRepository, TablesService],
})
export class TablesModule {}
