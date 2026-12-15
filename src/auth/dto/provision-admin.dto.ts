import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class ProvisionAdminDto {
  @IsString()
  @MinLength(4)
  @MaxLength(20)
  @ApiProperty({ example: 'studio_admin' })
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(20)
  @Matches(/((?=.*\d)|(?=.*\W+))(?![.\n])(?=.*[A-Z])(?=.*[a-z]).*$/, {
    message: 'Password is too weak',
  })
  @ApiProperty({ example: 'StrongP@ssw0rd' })
  password: string;

  @IsEmail()
  @ApiProperty({ example: 'admin@example.com' })
  email: string;

  @Matches(/^\+?[1-9]\d{1,14}$/, {
    message: 'phoneNumber must be a valid international number',
  })
  @ApiProperty({ example: '+12025550123' })
  phoneNumber: string;

  @IsOptional()
  @IsUrl({}, { message: 'avatarUrl must be a valid URL' })
  @ApiPropertyOptional()
  avatarUrl?: string;
}
