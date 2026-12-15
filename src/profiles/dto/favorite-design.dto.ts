import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class FavoriteDesignDto {
  @IsUUID()
  @ApiProperty({ format: 'uuid' })
  designId: string;
}
