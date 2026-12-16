import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { SocialLinksDto } from 'src/profiles/dto/update-technician-profile.dto';

export class CreateNailTechProfileDto {
  // model NailTechProfile{
  //     id String @id @default(uuid())
  //     userId String @unique
  //     bio String?
  //     yearOfExp Int @default(0)
  //     ratingAgv Float @default(0.0)
  //     bufferMinutes Int @default(15)
  //     workingHours Json
  //     createdAt       DateTime @default(now())
  //     updatedAt       DateTime @updatedAt
  //     user User @relation(fields: [userId], references: [id], onDelete: Cascade)
  //     @@index([userId]) // Optional: Improves query performance on the foreign key
  //   }
  @IsString()
  @ApiProperty({
    description: 'User Id of a nail tech FK',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: true,
  })
  userId: string;

  @IsOptional()
  @IsString()
  @ApiProperty({
    description: 'bio of a nail tech',
    example: 'I am a manicurist can do acrylic',
    minLength: 10,
    maxLength: 50,
    required: false,
  })
  bio?: string;

  @IsInt()
  @ApiProperty({
    description: 'Year of Experience',
    example: 5,
    required: true,
  })
  yearOfExp: number;

  @IsNumber()
  @ApiProperty({
    description: 'Rating of nail tech',
    example: 4.5,
    required: true,
  })
  ratingAvg: number;

  @IsInt()
  @ApiProperty({
    description: 'Buffer time between appointments (minutes)',
    example: 15,
    required: true,
  })
  bufferMinutes: number;

  @IsObject()
  @ApiProperty({
    description:
      'Weekly hours. Weekday keys accept "09:00-17:00" ranges. A canonical document may include week, holidays, vacations, and timeZone. A legacy { start, end } applies to every day.',
    example: {
      monday: ['09:00-12:00', '13:00-17:00'],
      tuesday: ['10:00-18:00'],
    },
    required: true,
  })
  workingHours: object;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @ApiPropertyOptional({ example: 'Mina Nails' })
  businessName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @ApiPropertyOptional()
  description?: string;

  @IsOptional()
  @IsUrl()
  @ApiPropertyOptional()
  profilePictureUrl?: string;

  @IsOptional()
  @IsUrl()
  @ApiPropertyOptional()
  coverImageUrl?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  @ApiPropertyOptional({ example: ['gel'] })
  specialties?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @ApiPropertyOptional()
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @ApiPropertyOptional({ example: 'America/New_York' })
  timeZone?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => SocialLinksDto)
  @ApiPropertyOptional({ type: SocialLinksDto })
  socialLinks?: SocialLinksDto;
}
