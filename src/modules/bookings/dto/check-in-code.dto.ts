import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class CheckInByCodeDto {
  @ApiProperty({
    example: 'AANGAN:AG-1A2B3C4D5E6F',
    description: 'Raw QR payload or the printed check-in code',
  })
  @IsString()
  @MinLength(4)
  @MaxLength(80)
  code!: string;
}
