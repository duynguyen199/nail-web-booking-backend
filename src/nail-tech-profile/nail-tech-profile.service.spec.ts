import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from 'src/prisma/prisma.service';
import { NailTechProfileService } from './nail-tech-profile.service';

describe('NailTechProfileService', () => {
  let service: NailTechProfileService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NailTechProfileService,
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();

    service = module.get<NailTechProfileService>(NailTechProfileService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
