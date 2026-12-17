import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { RequestRateLimiter } from 'src/auth/rate-limit';
import { NotificationModule } from 'src/notification/notification.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { QueueModule } from 'src/queue/queue.module';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import { RescheduleController } from './reschedule.controller';
import { RescheduleService } from './reschedule.service';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    SchedulingModule,
    NotificationModule,
    QueueModule,
  ],
  controllers: [RescheduleController],
  providers: [RescheduleService, RequestRateLimiter],
  exports: [RescheduleService],
})
export class RescheduleModule {}
