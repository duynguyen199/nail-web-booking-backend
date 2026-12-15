import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, ValidateIf } from 'class-validator';

export class LinkPortfolioServiceDto {
  @ApiProperty({
    nullable: true,
    description:
      'Technician service to show on this design. Null leaves the design unpriced.',
    example: '8f14e45e-ceea-467a-9a36-dedd4bf1d7f1',
  })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  technicianServiceId: string | null;
}
