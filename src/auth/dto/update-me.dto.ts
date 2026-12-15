import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUrl, Matches } from 'class-validator';

export class UpdateMeDto {
  @IsOptional()
  @Matches(/^\+?[1-9]\d{1,14}$/, {
    message: 'phoneNumber must be a valid international number',
  })
  @ApiPropertyOptional({ example: '+12025550123' })
  phoneNumber?: string;

  @IsOptional()
  @IsUrl({}, { message: 'avatarUrl must be a valid URL' })
  @ApiPropertyOptional({ example: 'https://example.com/avatar.jpg' })
  avatarUrl?: string;
}
