import { Test, TestingModule } from '@nestjs/testing';
import { NailTechProfileController } from './nail-tech-profile.controller';
import { NailTechProfileService } from './nail-tech-profile.service';

describe('NailTechProfileController', () => {
  let controller: NailTechProfileController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NailTechProfileController],
      providers: [{ provide: NailTechProfileService, useValue: {} }],
    }).compile();

    controller = module.get(NailTechProfileController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
