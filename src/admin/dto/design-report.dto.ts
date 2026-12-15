import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { ReportStatus } from '../admin.types';

export class CreateDesignReportDto {
  @IsUUID()
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  designId: string;

  @IsString()
  @MinLength(10)
  @MaxLength(500)
  @ApiProperty({ example: 'This photo is not a nail design.' })
  reason: string;
}

export class ReportSearchQuery {
  @IsOptional()
  @IsIn(['OPEN', 'DISMISSED', 'REMOVED'])
  @ApiPropertyOptional({ enum: ['OPEN', 'DISMISSED', 'REMOVED'] })
  status?: ReportStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @ApiPropertyOptional()
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiPropertyOptional()
  limit?: number;
}

export class AuditSearchQuery {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @ApiPropertyOptional({ example: 'ACCOUNT_SUSPENDED' })
  action?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @ApiPropertyOptional()
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiPropertyOptional()
  limit?: number;
}
