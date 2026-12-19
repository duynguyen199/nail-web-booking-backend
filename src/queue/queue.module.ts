import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { AutoCancelProcessor } from './auto-cancel.processor/auto-cancel.processor';
import { PrismaService } from 'src/prisma/prisma.service';
import { NotificationModule } from 'src/notification/notification.module';
import { ReminderProcessors } from 'src/appointment/processors/reminder/reminder.processors';
import { SmsModule } from 'src/sms/sms.module';
import { JobDispatch } from './job-dispatch';
import { OutboxController } from './outbox.controller';
import { AuthModule } from 'src/auth/auth.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    BullModule.forRoot({
      connection: { url: process.env.REDIS_URL },
    }),
    BullModule.registerQueue({ name: 'reminderQueue' }, { name: 'autoCancel' }),
    NotificationModule,
    SmsModule,
    AuthModule,
  ],
  providers: [
    AutoCancelProcessor,
    ReminderProcessors,
    PrismaService,
    JobDispatch,
  ],
  controllers: [OutboxController],
  exports: [BullModule, JobDispatch],
})
export class QueueModule {}
