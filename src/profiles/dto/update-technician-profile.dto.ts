import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SocialLinksDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @ApiPropertyOptional({ example: 'https://instagram.com/mina.nails' })
  instagram?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @ApiPropertyOptional()
  facebook?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @ApiPropertyOptional()
  tiktok?: string | null;

  @IsOptional()
  @IsUrl({}, { message: 'website must be a valid URL' })
  @ApiPropertyOptional({ example: 'https://minanails.example' })
  website?: string | null;
}

export class UpdateTechnicianProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @ApiPropertyOptional({ example: 'Mina Nails' })
  businessName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @ApiPropertyOptional({ example: 'Gel, acrylic, and nail art.' })
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @ApiPropertyOptional({ example: 'Ten years behind the table.' })
  bio?: string | null;

  @IsOptional()
  @IsUrl({}, { message: 'profilePictureUrl must be a valid URL' })
  @ApiPropertyOptional({ example: 'https://example.com/profile.jpg' })
  profilePictureUrl?: string | null;

  @IsOptional()
  @IsUrl({}, { message: 'coverImageUrl must be a valid URL' })
  @ApiPropertyOptional({ example: 'https://example.com/cover.jpg' })
  coverImageUrl?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(80)
  @ApiPropertyOptional({ example: 8 })
  yearOfExp?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ApiPropertyOptional({ example: ['gel', 'nail art'] })
  specialties?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @ApiPropertyOptional({ example: 'Arlington, VA' })
  location?: string | null;

  @IsOptional()
  @Matches(/^[A-Za-z_+-][A-Za-z0-9_+/-]{0,63}$/, {
    message: 'timeZone must be an IANA name such as America/New_York',
  })
  @ApiPropertyOptional({ example: 'America/New_York' })
  timeZone?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => SocialLinksDto)
  @ApiPropertyOptional({ type: SocialLinksDto })
  socialLinks?: SocialLinksDto;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  @ApiPropertyOptional({ example: 15 })
  bufferMinutes?: number;

  @IsOptional()
  @IsObject()
  @ApiPropertyOptional({
    description:
      'Weekly hours. Weekday keys accept "09:00-17:00" ranges. A canonical document may include week, holidays, vacations, and timeZone. A legacy { start, end } applies to every day. An empty day is a day off. Two ranges on one day leave a lunch gap.',
    example: {
      timeZone: 'America/New_York',
      week: {
        monday: [
          { start: '09:00', end: '12:00' },
          { start: '13:00', end: '17:00' },
        ],
        sunday: [],
      },
      holidays: [{ date: '2026-12-25', name: 'Christmas' }],
      vacations: [{ startDate: '2026-12-28', endDate: '2026-12-30' }],
    },
  })
  workingHours?: object;
}
