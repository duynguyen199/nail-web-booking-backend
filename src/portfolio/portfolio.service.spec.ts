import { Test, TestingModule } from '@nestjs/testing';
import { ImageService } from 'src/images/image.service';
import { PortfolioService } from './portfolio.service';

describe('PortfolioService', () => {
  let service: PortfolioService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [PortfolioService, { provide: ImageService, useValue: {} }],
    }).compile();

    service = module.get(PortfolioService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
