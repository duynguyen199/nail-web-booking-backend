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

export class ExploreDesignsQuery {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'nude' })
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'almond' })
  shape?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'medium' })
  length?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @ApiPropertyOptional({
    description: 'Catalog service name or service category name',
    example: 'Gel',
  })
  category?: string;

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
  @Max(50)
  @ApiPropertyOptional({ default: 12 })
  limit?: number;

  @IsOptional()
  @IsIn(['newest', 'oldest', 'price_asc', 'price_desc'])
  @ApiPropertyOptional({
    enum: ['newest', 'oldest', 'price_asc', 'price_desc'],
    default: 'newest',
  })
  sort?: 'newest' | 'oldest' | 'price_asc' | 'price_desc';
}
