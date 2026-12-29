import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Trims strings and converts blank strings to null so area can be omitted/cleared. */
export const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

export class CreateTableDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Branch that owns the table; defaults to the main branch',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({ example: 'T8', minLength: 2, maxLength: 50 })
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'name must be at least 2 characters long' })
  @MaxLength(50)
  name!: string;

  @ApiProperty({ example: 4, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  capacity!: number;

  @ApiPropertyOptional({
    example: 'Window',
    nullable: true,
    maxLength: 100,
    description: 'Optional area/zone label; blank clears it',
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(100)
  area?: string | null;
}
