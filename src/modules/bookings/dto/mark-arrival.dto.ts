import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const ARRIVAL_STATES = ['CHECK_IN', 'SEAT'] as const;
export type ArrivalState = (typeof ARRIVAL_STATES)[number];

export class MarkArrivalDto {
  @ApiProperty({
    enum: ARRIVAL_STATES,
    description: 'CHECK_IN marks arrival at the restaurant; SEAT marks the guest seated',
  })
  @IsIn(ARRIVAL_STATES)
  state!: ArrivalState;
}
