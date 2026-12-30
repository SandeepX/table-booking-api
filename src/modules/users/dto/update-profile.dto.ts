import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Sandeep Pant', minLength: 2, maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'name must be at least 2 characters long' })
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    example: '+9779800000000',
    nullable: true,
    description: '7-15 digits with optional leading +; send null to clear',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'phone must be 7-15 digits with an optional leading +',
  })
  phone?: string | null;

  @ApiPropertyOptional({
    enum: ['en', 'ne'],
    description: 'Preferred language for customer pages and emails',
  })
  @IsOptional()
  @IsIn(['en', 'ne'])
  preferredLanguage?: 'en' | 'ne';
}
