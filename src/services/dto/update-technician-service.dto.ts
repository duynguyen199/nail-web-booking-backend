import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsNumber, IsOptional, Min } from 'class-validator';

export class UpdateTechnicianServiceDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @ApiPropertyOptional({ example: 90 })
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @ApiPropertyOptional({ example: 90 })
  durationMinutes?: number;

  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({ example: false })
  isActive?: boolean;
}
