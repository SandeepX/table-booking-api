import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { Role } from '../../../generated/prisma/client';
import { UpdateProfileDto } from './update-profile.dto';

export class AdminUpdateUserDto extends UpdateProfileDto {
  @ApiPropertyOptional({ enum: Role })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Home branch for STAFF accounts; null means no branch (admins ignore this)',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string | null;

  @ApiPropertyOptional({
    description: 'Set to false to deactivate the account',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
