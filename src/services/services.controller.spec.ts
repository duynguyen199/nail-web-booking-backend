import { Test, TestingModule } from '@nestjs/testing';
import { RolesGuard } from 'src/auth/roles.guard';
import { ServicesController } from './services.controller';
import { ServicesService } from './services.service';

describe('ServicesController', () => {
  let controller: ServicesController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ServicesController],
      providers: [
        {
          provide: ServicesService,
          useValue: {
            createService: jest.fn(),
            getListService: jest.fn(),
            removeService: jest.fn(),
            updateService: jest.fn(),
            createTechnicianService: jest.fn(),
            listTechnicianServices: jest.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ServicesController>(ServicesController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
