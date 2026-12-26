import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { trimToNull } from './create-table.dto';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateTableDto {
  @ApiPropertyOptional({ example: 'T8', minLength: 2, maxLength: 50 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'name must be at least 2 characters long' })
  @MaxLength(50)
  name?: string;

  @ApiPropertyOptional({ example: 6, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  capacity?: number;

  @ApiPropertyOptional({
    example: 'Terrace',
    nullable: true,
    maxLength: 100,
    description: 'Send null or a blank string to clear the area',
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(100)
  area?: string | null;

  @ApiPropertyOptional({
    description: 'Set to false to take the table out of service',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
