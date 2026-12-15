import { Test, TestingModule } from '@nestjs/testing';
import { RolesGuard } from 'src/auth/roles.guard';
import { NailTechProfileController } from './nail-tech-profile.controller';
import { NailTechProfileService } from './nail-tech-profile.service';

describe('NailTechProfileController', () => {
  let controller: NailTechProfileController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NailTechProfileController],
      providers: [
        {
          provide: NailTechProfileService,
          useValue: {
            createNailTechProfile: jest.fn(),
            getAllTech: jest.fn(),
            getTechById: jest.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<NailTechProfileController>(
      NailTechProfileController,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
