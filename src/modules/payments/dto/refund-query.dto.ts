import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

export const REFUND_STATUS_FILTERS = [
  'PENDING',
  'REFUNDED',
  'NOT_ELIGIBLE',
  'ALL',
] as const;

export type RefundStatusFilter = (typeof REFUND_STATUS_FILTERS)[number];

export class ListRefundsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: REFUND_STATUS_FILTERS,
    default: 'PENDING',
    description:
      'Refund queue status; PENDING = eligible awaiting manual gateway refund',
  })
  @IsOptional()
  @IsIn(REFUND_STATUS_FILTERS)
  status?: RefundStatusFilter;
}
