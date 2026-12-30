import { ApiProperty } from '@nestjs/swagger';
import { Role } from '../../../generated/prisma/client';
import { PaginationMetaDto } from '../../../common/dto/pagination-meta.dto';

export class UserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'customer@example.com' })
  email!: string;

  @ApiProperty({ example: 'Sandeep Pant' })
  name!: string;

  @ApiProperty({ nullable: true, example: '+9779800000000' })
  phone!: string | null;

  @ApiProperty({ enum: Role, example: Role.CUSTOMER })
  role!: Role;

  @ApiProperty({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ enum: ['en', 'ne'], example: 'en' })
  preferredLanguage!: string;

  @ApiProperty({ nullable: true, description: 'Object-storage key of the profile image' })
  imageKey!: string | null;

  @ApiProperty({ nullable: true, description: 'Public URL of the profile image' })
  imageUrl!: string | null;

  @ApiProperty({ example: 0 })
  noShowCount!: number;

  @ApiProperty({ description: 'True when the customer is flagged as a repeat no-show' })
  repeatNoShow!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class PaginatedUsersResponseDto {
  @ApiProperty({ type: [UserResponseDto] })
  data!: UserResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
