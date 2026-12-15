import { Injectable } from '@nestjs/common';
import { ScheduleService } from 'src/scheduling/schedule.service';

@Injectable()
export class SlotsService {
  constructor(private readonly schedule: ScheduleService) {}

  getAvailableSlots(
    techId: string,
    serviceId: string,
    date: string,
    portfolioImageId?: string,
  ) {
    return this.schedule.availableSlots(
      techId,
      serviceId,
      date,
      portfolioImageId,
    );
  }
}
