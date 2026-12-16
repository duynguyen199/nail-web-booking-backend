import { Module } from '@nestjs/common';
import { PrismaModule } from 'src/prisma/prisma.module';
import { ScheduleService } from './schedule.service';

@Module({
  imports: [PrismaModule],
  providers: [ScheduleService],
  exports: [ScheduleService],
})
export class SchedulingModule {}
