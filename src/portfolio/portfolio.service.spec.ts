import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { ImageService } from 'src/images/image.service';
import { PortfolioService } from './portfolio.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { LinkPortfolioServiceDto } from './dto/link-portfolio-service.dto';

describe('PortfolioService public designs', () => {
  let service: PortfolioService;
  const prisma = {
    portfolioImage: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    technicianService: {
      findUnique: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ImageService,
          useValue: { listPortfolio: jest.fn().mockResolvedValue([]) },
        },
      ],
    }).compile();
    service = module.get(PortfolioService);
  });

  it('returns each design’s own price and duration, and null for an unpriced design', async () => {
    prisma.portfolioImage.findMany.mockResolvedValue([
      designRow('design-gel', {
        id: 'offer-gel',
        price: 85,
        durationMinutes: 75,
        catalogPrice: 40,
        name: 'Gel manicure',
      }),
      designRow('design-acrylic', {
        id: 'offer-acrylic',
        price: 120,
        durationMinutes: 150,
        catalogPrice: 90,
        name: 'Acrylic full set',
      }),
      {
        id: 'design-plain',
        techId: 'tech-a',
        key: 'portfolio/plain.jpg',
        url: 'https://cdn.example/plain.jpg',
        createdAt: new Date('2026-12-15T13:00:00.000Z'),
        technicianService: null,
      },
    ]);

    const designs = await service.getPortfolioByTechId('tech-a');

    expect(designs).toHaveLength(3);
    expect(designs[0].service).toMatchObject({
      id: 'offer-gel',
      name: 'Gel manicure',
      price: 85,
      durationMinutes: 75,
    });
    expect(designs[1].service).toMatchObject({
      id: 'offer-acrylic',
      name: 'Acrylic full set',
      price: 120,
      durationMinutes: 150,
    });
    expect(designs[0].service?.price).not.toBe(40);
    expect(designs[1].service?.price).not.toBe(90);
    expect(designs[2].service).toBeNull();
  });

  it('returns service null when the technician service is inactive', async () => {
    prisma.portfolioImage.findMany.mockResolvedValue([
      designRow('design-gel', {
        id: 'offer-gel',
        price: 85,
        durationMinutes: 75,
        catalogPrice: 40,
        name: 'Gel manicure',
        offeringActive: false,
      }),
    ]);

    const designs = await service.getPortfolioByTechId('tech-a');

    expect(designs[0].service).toBeNull();
  });

  it('returns service null when the catalog service is inactive', async () => {
    prisma.portfolioImage.findMany.mockResolvedValue([
      designRow('design-gel', {
        id: 'offer-gel',
        price: 85,
        durationMinutes: 75,
        catalogPrice: 40,
        name: 'Gel manicure',
        catalogActive: false,
      }),
    ]);

    const designs = await service.getPortfolioByTechId('tech-a');

    expect(designs[0].service).toBeNull();
  });

  it('rejects a service that belongs to a different technician', async () => {
    prisma.portfolioImage.findUnique.mockResolvedValue({
      id: 'design-gel',
      techId: 'tech-a',
    });
    prisma.technicianService.findUnique.mockResolvedValue({
      id: 'offer-other',
      techId: 'tech-b',
      isActive: true,
      service: { isActive: true },
    });

    await expect(
      service.linkDesign(
        { id: 'tech-a', role: 'NAIL_TECH' },
        'design-gel',
        'offer-other',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.portfolioImage.update).not.toHaveBeenCalled();
  });

  it('clears the price when technicianServiceId is null', async () => {
    prisma.portfolioImage.findUnique.mockResolvedValue({
      id: 'design-gel',
      techId: 'tech-a',
    });
    prisma.portfolioImage.update.mockResolvedValue({
      id: 'design-gel',
      techId: 'tech-a',
      key: 'portfolio/gel.jpg',
      url: 'https://cdn.example/gel.jpg',
      createdAt: new Date('2026-12-15T15:00:00.000Z'),
      technicianService: null,
    });

    const design = await service.linkDesign(
      { id: 'tech-a', role: 'NAIL_TECH' },
      'design-gel',
      null,
    );

    expect(prisma.portfolioImage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { technicianServiceId: null },
      }),
    );
    expect(design.service).toBeNull();
  });
});

describe('LinkPortfolioServiceDto', () => {
  it('accepts null so a design can stay unpriced', async () => {
    const dto = plainToInstance(LinkPortfolioServiceDto, {
      technicianServiceId: null,
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects a missing technician service id', async () => {
    const dto = plainToInstance(LinkPortfolioServiceDto, {});
    await expect(validate(dto)).resolves.not.toHaveLength(0);
  });
});

function designRow(
  id: string,
  offering: {
    id: string;
    price: number;
    durationMinutes: number;
    catalogPrice: number;
    name: string;
    offeringActive?: boolean;
    catalogActive?: boolean;
  },
) {
  return {
    id,
    techId: 'tech-a',
    key: `portfolio/${id}.jpg`,
    url: `https://cdn.example/${id}.jpg`,
    createdAt: new Date('2026-12-15T15:00:00.000Z'),
    technicianService: {
      id: offering.id,
      serviceId: `catalog-${offering.id}`,
      techId: 'tech-a',
      price: offering.price,
      durationMinutes: offering.durationMinutes,
      isActive: offering.offeringActive ?? true,
      service: {
        name: offering.name,
        description: `${offering.name} description`,
        isActive: offering.catalogActive ?? true,
        price: offering.catalogPrice,
      },
    },
  };
}
