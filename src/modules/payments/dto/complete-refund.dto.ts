import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export class CompleteRefundDto {
  @ApiPropertyOptional({
    example: 'ESEWA-REF-12345',
    maxLength: 200,
    nullable: true,
    description: 'Manual gateway refund transaction/reference id',
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(200)
  reference?: string | null;

  @ApiPropertyOptional({
    example: 'Refunded via eSewa merchant portal',
    maxLength: 300,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(300)
  note?: string | null;
}
