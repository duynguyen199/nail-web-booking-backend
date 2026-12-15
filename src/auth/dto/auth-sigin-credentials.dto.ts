import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SignInDTO {
  @IsString()
  @MinLength(1)
  @MaxLength(254)
  @ApiProperty({
    description: 'Username or email address',
    example: 'duy_nguyen',
  })
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @ApiProperty({ example: 'StrongP@ssw0rd' })
  password: string;
}
