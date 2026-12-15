import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type {
  AccountStatusName,
  TechnicianStatusName,
  UserRoleName,
} from 'src/auth/auth.types';

export class UserSearchQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @ApiPropertyOptional({ description: 'Match username, email, or phone' })
  q?: string;

  @IsOptional()
  @IsIn(['CLIENT', 'NAIL_TECH', 'ADMIN'])
  @ApiPropertyOptional({ enum: ['CLIENT', 'NAIL_TECH', 'ADMIN'] })
  role?: UserRoleName;

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'DISABLED'])
  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'DISABLED'] })
  accountStatus?: AccountStatusName;

  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'])
  @ApiPropertyOptional({
    enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  })
  technicianStatus?: TechnicianStatusName;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @ApiPropertyOptional({ default: 1 })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiPropertyOptional({ default: 20 })
  limit?: number;
}
