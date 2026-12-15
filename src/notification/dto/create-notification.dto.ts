import { ApiProperty } from '@nestjs/swagger';
export enum NotificationType {
  PORTFOLIO_UPLOAD = 'PORTFOLIO_UPLOAD',
  APPOINTMENT_CREATED = 'APPOINTMENT_CREATED',
  APPOINTMENT_CONFIRMED = 'APPOINTMENT_CONFIRMED',
  APPOINTMENT_DENIED = 'APPOINTMENT_DENIED',
  GENERAL = 'GENERAL',
  APPOINTMENT_CHECKED_IN = 'APPOINTMENT_CHECKED_IN',
  APPOINTMENT_CANCELLED = 'APPOINTMENT_CANCELLED',
}
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class CreateNotificationDto {
  @ApiProperty({
    example: 'user-123',
    description: 'User ID receiving the notification',
  })
  @IsString()
  userId: string;

  @ApiProperty({
    enum: NotificationType,
    description: 'Type of the notification',
  })
  @IsEnum(NotificationType)
  type: NotificationType;

  @ApiProperty({
    example: 'New appointment booked',
    description: 'Notification title',
  })
  @IsString()
  title: string;

  @ApiProperty({
    example: 'Client John booked an appointment',
    required: false,
  })
  @IsOptional()
  @IsString()
  body?: string;
}
