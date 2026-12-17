import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type {
  DesignAudienceName,
  DesignPublicationName,
} from '../public-design';

export class UpdateDesignDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @ApiPropertyOptional({ example: 'Soft almond set' })
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @ApiPropertyOptional({ example: 'Nude gel with a chrome tip' })
  description?: string;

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
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ApiPropertyOptional({ example: ['nude', 'chrome'] })
  colors?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'gel' })
  technique?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'gloss' })
  finish?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'minimal' })
  style?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'wedding' })
  occasion?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED'])
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] })
  publication?: DesignPublicationName;

  @IsOptional()
  @IsIn(['PUBLIC', 'PRIVATE'])
  @ApiPropertyOptional({ enum: ['PUBLIC', 'PRIVATE'] })
  audience?: DesignAudienceName;
}
