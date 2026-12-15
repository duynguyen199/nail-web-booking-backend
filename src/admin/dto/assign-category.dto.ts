import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, ValidateIf } from 'class-validator';

export class AssignCategoryDto {
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  @ApiProperty({
    nullable: true,
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  categoryId: string | null;
}
