import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MAX_DELAY_MINUTES } from '../request-rules';

export class ProposalDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  appointmentId!: string;

  @ApiProperty({ example: '2027-06-14T15:00:00.000Z' })
  @IsISO8601()
  proposedStartAt!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  personalizedMessage?: string;
}

export class CreateRescheduleRequestsDto {
  @ApiPropertyOptional({
    description:
      'Shift each selected appointment by this many minutes. Presets are 10, 15, 30, 45, and 60. Any whole number from 1 to 720 is a custom delay.',
    minimum: 1,
    maximum: MAX_DELAY_MINUTES,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DELAY_MINUTES)
  delayMinutes?: number;

  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  appointmentIds?: string[];

  @ApiPropertyOptional({ type: [ProposalDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProposalDto)
  proposals?: ProposalDto[];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  personalizedMessage?: string;
}

export class PreviewRescheduleDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_DELAY_MINUTES })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_DELAY_MINUTES)
  delayMinutes?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('4', { each: true })
  appointmentIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  proposedStartAt?: string;
}
