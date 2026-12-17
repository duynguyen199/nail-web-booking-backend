import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateRescheduleRequestDto {
  @ApiPropertyOptional({
    description: 'One confirmed appointment to ask about',
  })
  @IsOptional()
  @IsUUID()
  appointmentId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Confirmed appointments that should each receive this delay',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  appointmentIds?: string[];

  @ApiPropertyOptional({
    example: 30,
    description:
      'Minutes to move each visit. Presets are 10, 15, 30, 45, and 60.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-14 * 24 * 60)
  @Max(60 * 24 * 60)
  delayMinutes?: number;

  @ApiPropertyOptional({
    example: '2026-12-22T15:00:00.000Z',
    description: 'Another open time. Use this for one appointment.',
  })
  @IsOptional()
  @IsDateString()
  proposedStartAt?: string;

  @ApiProperty({ example: 'The previous appointment is running long.' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason: string;

  @ApiPropertyOptional({
    example: 'I can still do the same design at the new time.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  personalizedMessage?: string;
}
