import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

const trimOptional = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export class CancelBookingDto {
  @ApiPropertyOptional({
    example: 'Change of plans',
    maxLength: 300,
    description: 'Optional cancellation reason',
  })
  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  @MaxLength(300)
  reason?: string | null;
}
