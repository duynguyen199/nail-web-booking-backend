import { Module } from '@nestjs/common';
import { SchedulingModule } from 'src/scheduling/scheduling.module';
import { SlotsController } from './slots.controller';
import { SlotsService } from './slots.service';

@Module({
  imports: [SchedulingModule],
  providers: [SlotsService],
  controllers: [SlotsController],
})
export class SlotsModule {}
