import { ApiProperty } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../../common/dto/pagination-meta.dto';

export class TableResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'T1' })
  name!: string;

  @ApiProperty({ example: 4 })
  capacity!: number;

  @ApiProperty({ nullable: true, example: 'Window' })
  area!: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class PaginatedTablesResponseDto {
  @ApiProperty({ type: [TableResponseDto] })
  data!: TableResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class TableAvailabilityResponseDto {
  @ApiProperty({ type: String, format: 'date-time' })
  startsAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  endsAt!: Date;

  @ApiProperty({ example: 4 })
  partySize!: number;

  @ApiProperty({ nullable: true, example: null })
  area!: string | null;

  @ApiProperty({
    type: [TableResponseDto],
    description: 'Active tables with enough capacity and no blocking overlap',
  })
  tables!: TableResponseDto[];

  @ApiProperty({
    type: [TableResponseDto],
    nullable: true,
    description:
      'Suggested automatic assignment: one table, or joined tables for a large group',
  })
  assignment!: TableResponseDto[] | null;
}
