import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { NotificationModule } from 'src/notification/notification.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { QueueModule } from 'src/queue/queue.module';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import { AppointmentController } from './appointment.controller';
import { AppointmentService } from './appointment.service';
import { RescheduleRequestController } from './reschedule-request.controller';
import { RescheduleRequestService } from './reschedule-request.service';

@Module({
  imports: [
    QueueModule,
    PrismaModule,
    AuthModule,
    SchedulingModule,
    NotificationModule,
  ],
  controllers: [AppointmentController, RescheduleRequestController],
  providers: [AppointmentService, RescheduleRequestService],
})
export class AppointmentModule {}
