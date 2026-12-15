import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export const PUBLIC_REGISTRATION_ROLES = ['CLIENT', 'NAIL_TECH'] as const;

export class RegisterDto {
  @IsString()
  @MinLength(4)
  @MaxLength(20)
  @ApiProperty({ example: 'duy_nguyen', minLength: 4, maxLength: 20 })
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(20)
  @Matches(/((?=.*\d)|(?=.*\W+))(?![.\n])(?=.*[A-Z])(?=.*[a-z]).*$/, {
    message: 'Password is too weak',
  })
  @ApiProperty({ example: 'StrongP@ssw0rd', minLength: 8, maxLength: 20 })
  password: string;

  @IsEmail()
  @ApiProperty({ example: 'abc@gmail.com' })
  email: string;

  @Matches(/^\+?[1-9]\d{1,14}$/, {
    message: 'phoneNumber must be a valid international number',
  })
  @ApiProperty({ example: '+12025550123' })
  phoneNumber: string;

  @IsIn(PUBLIC_REGISTRATION_ROLES, {
    message: 'role must be CLIENT or NAIL_TECH',
  })
  @ApiProperty({ enum: PUBLIC_REGISTRATION_ROLES, example: 'CLIENT' })
  role: (typeof PUBLIC_REGISTRATION_ROLES)[number];

  @IsOptional()
  @IsUrl({}, { message: 'avatarUrl must be a valid URL' })
  @ApiPropertyOptional({ example: 'https://example.com/avatar.jpg' })
  avatarUrl?: string;
}
