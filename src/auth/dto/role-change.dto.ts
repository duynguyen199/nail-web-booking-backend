import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const ASSIGNABLE_ROLES = ['CLIENT', 'NAIL_TECH', 'ADMIN'] as const;

export class RoleChangeDto {
  @IsIn(ASSIGNABLE_ROLES)
  @ApiProperty({ enum: ASSIGNABLE_ROLES })
  role: (typeof ASSIGNABLE_ROLES)[number];
}

export class TechnicianStatusDto {
  @IsIn(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'])
  @ApiProperty({
    enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'],
  })
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
}

export class AccountStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'DISABLED'])
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED', 'DISABLED'] })
  status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
}
