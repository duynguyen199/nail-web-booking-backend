import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class NailPreferencesDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ApiPropertyOptional({ example: ['almond', 'square'] })
  shapes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ApiPropertyOptional({ example: ['short', 'medium'] })
  lengths?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ApiPropertyOptional({ example: ['black', 'nude'] })
  colors?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  @ApiPropertyOptional({ example: 'Gel only, no acrylic' })
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @ApiPropertyOptional({ example: 'Arlington, VA' })
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: '50-100' })
  budget?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'wedding' })
  occasion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'minimal' })
  style?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @ApiPropertyOptional({ example: 'gloss' })
  finish?: string;
}

export class UpdateClientProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @ApiPropertyOptional({ example: 'Mina Nguyen' })
  fullName?: string;

  @IsOptional()
  @IsEmail()
  @ApiPropertyOptional({ example: 'mina@example.com' })
  email?: string;

  @IsOptional()
  @Matches(/^\+?[1-9]\d{1,14}$/, {
    message: 'phoneNumber must be a valid international number',
  })
  @ApiPropertyOptional({ example: '+12025550123' })
  phoneNumber?: string;

  @IsOptional()
  @IsUrl({}, { message: 'avatarUrl must be a valid URL' })
  @ApiPropertyOptional({ example: 'https://example.com/avatar.jpg' })
  avatarUrl?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => NailPreferencesDto)
  @ApiPropertyOptional({ type: NailPreferencesDto })
  nailPreferences?: NailPreferencesDto;
}
