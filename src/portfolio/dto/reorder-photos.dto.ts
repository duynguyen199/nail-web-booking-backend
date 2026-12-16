import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsUUID,
} from 'class-validator';

export class ReorderPhotosDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @IsUUID('4', { each: true })
  @ApiProperty({
    description: 'Every photo on the design, in the order to display',
    type: [String],
  })
  photoIds!: string[];

  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({
    description:
      'Photo that becomes the design cover. Defaults to the current cover.',
  })
  coverPhotoId?: string;
}
