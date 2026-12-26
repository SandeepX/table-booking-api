import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const STAFF_BOOKING_STATUSES = ['COMPLETED', 'NO_SHOW'] as const;
export type StaffBookingStatus = (typeof STAFF_BOOKING_STATUSES)[number];

export class UpdateBookingStatusDto {
  @ApiProperty({
    enum: STAFF_BOOKING_STATUSES,
    description:
      'Staff-controlled terminal status for a CONFIRMED booking (COMPLETED or NO_SHOW)',
  })
  @IsIn(STAFF_BOOKING_STATUSES)
  status!: StaffBookingStatus;
}
