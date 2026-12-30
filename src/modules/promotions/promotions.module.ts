import { Module } from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module';
import {
  EventsController,
  PromoCodesController,
} from './promotions.controller';
import { PromotionsService } from './promotions.service';

@Module({
  imports: [BranchesModule],
  controllers: [PromoCodesController, EventsController],
  providers: [PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}
