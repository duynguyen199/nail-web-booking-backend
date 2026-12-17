import { Test, TestingModule } from '@nestjs/testing';
import { NotificationService } from 'src/notification/notification.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { JobDispatch } from 'src/queue/job-dispatch';
import { AutoCancelProcessor } from './auto-cancel.processor';

describe('AutoCancelProcessor', () => {
  let provider: AutoCancelProcessor;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AutoCancelProcessor,
        { provide: PrismaService, useValue: {} },
        {
          provide: NotificationService,
          useValue: { createNotification: jest.fn() },
        },
        {
          provide: JobDispatch,
          useValue: { cancelAppointmentJobs: jest.fn() },
        },
      ],
    }).compile();

    provider = module.get<AutoCancelProcessor>(AutoCancelProcessor);
  });

  it('should be defined', () => {
    expect(provider).toBeDefined();
  });
});
