import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

const FACTOR_CODE = /^[A-Za-z0-9-]{6,11}$/;

export class MfaCodeDto {
  @ApiProperty()
  @IsString()
  mfaToken!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/)
  code!: string;
}

export class DisableMfaDto {
  @ApiProperty()
  @IsString()
  @Length(8, 72)
  password!: string;

  @ApiProperty({
    example: '123456',
    description: 'Authenticator code or a single-use recovery code',
  })
  @IsString()
  @Matches(FACTOR_CODE)
  code!: string;
}

export class RegenerateRecoveryCodesDto {
  @ApiProperty()
  @IsString()
  @Length(8, 72)
  password!: string;

  @ApiProperty({
    example: '123456',
    description: 'Current authenticator code or an unused recovery code',
  })
  @IsString()
  @Matches(FACTOR_CODE)
  code!: string;
}

export class VerifyMfaDto {
  @ApiProperty()
  @IsString()
  mfaToken!: string;

  @ApiProperty({
    example: 'AB2CD-EF3GH',
    description: 'Authenticator code or a single-use recovery code',
  })
  @IsString()
  @Matches(FACTOR_CODE)
  code!: string;
}
