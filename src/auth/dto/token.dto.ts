import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class TokenDto {
  @IsString()
  @MinLength(20)
  @ApiProperty({ description: 'Opaque token from the email' })
  token: string;
}
