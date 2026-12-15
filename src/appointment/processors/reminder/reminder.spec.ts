import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from 'src/prisma/prisma.service';
import { SmsService } from 'src/sms/sms.service';
import { ReminderProcessors } from './reminder.processors';

describe('ReminderProcessors', () => {
  let provider: ReminderProcessors;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReminderProcessors,
        { provide: PrismaService, useValue: {} },
        { provide: SmsService, useValue: { sendSms: jest.fn() } },
      ],
    }).compile();

    provider = module.get<ReminderProcessors>(ReminderProcessors);
  });

  it('should be defined', () => {
    expect(provider).toBeDefined();
  });
});
