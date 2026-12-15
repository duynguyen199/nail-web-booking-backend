import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsUUID, Min } from 'class-validator';

export class CreateTechnicianServiceDto {
  @IsOptional()
  @IsUUID()
  @ApiProperty({
    required: false,
    description:
      'Technician user id. Admins must send it. A nail tech may omit it and prices their own services.',
    example: 'd47c3ff5-c0f9-48ee-83ec-8830d7f7282f',
  })
  techId?: string;

  @IsUUID()
  @ApiProperty({
    description: 'Catalog service this technician is pricing',
    example: '1413fa94-b292-4b02-8ab0-4f03942f72a9',
  })
  serviceId: string;

  @IsNumber()
  @Min(0)
  @ApiProperty({
    description: 'This technician’s price in US dollars',
    example: 85,
  })
  price: number;

  @IsInt()
  @Min(1)
  @ApiProperty({
    description: 'This technician’s duration in minutes',
    example: 75,
  })
  durationMinutes: number;
}
