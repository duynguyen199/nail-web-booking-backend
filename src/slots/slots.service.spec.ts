import { Test, TestingModule } from '@nestjs/testing';
import { ScheduleService } from 'src/scheduling/schedule.service';
import { SlotsService } from './slots.service';

describe('SlotsService', () => {
  let service: SlotsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SlotsService,
        { provide: ScheduleService, useValue: { availableSlots: jest.fn() } },
      ],
    }).compile();

    service = module.get<SlotsService>(SlotsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
