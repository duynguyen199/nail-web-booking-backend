import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { ServicesService } from './services.service';
import { PrismaService } from 'src/prisma/prisma.service';

describe('ServicesService technician prices', () => {
  let service: ServicesService;
  const findUser = jest.fn();
  const findService = jest.fn(
    (args: {
      where: { id: string };
    }): Promise<{
      id: string;
      name: string;
      description: string;
      isActive: boolean;
      price: number;
      durationMinutes: number;
    }> =>
      Promise.resolve({
        id: args.where.id,
        name: args.where.id,
        description: 'catalog',
        isActive: true,
        price: 10,
        durationMinutes: 15,
      }),
  );
  const createOffering = jest.fn(
    (args: {
      data: {
        techId: string;
        serviceId: string;
        price: number;
        durationMinutes: number;
      };
      include: { service: boolean };
    }): Promise<{
      id: string;
      techId: string;
      serviceId: string;
      price: number;
      durationMinutes: number;
      isActive: boolean;
      service: { name: string; description: string };
    }> =>
      Promise.resolve({
        id: `offer-${args.data.serviceId}`,
        techId: args.data.techId,
        serviceId: args.data.serviceId,
        price: args.data.price,
        durationMinutes: args.data.durationMinutes,
        isActive: true,
        service: {
          name:
            args.data.serviceId === 'gel' ? 'Gel manicure' : 'Acrylic full set',
          description: 'catalog',
        },
      }),
  );
  const prisma = {
    user: { findUnique: findUser },
    service: { findUnique: findService },
    technicianService: { create: createOffering },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServicesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get(ServicesService);
  });

  it('saves a different price and duration on each technician service', async () => {
    findUser.mockResolvedValue({
      id: 'tech-a',
      role: 'NAIL_TECH',
    });

    const gel = await service.createTechnicianService(
      { id: 'tech-a', role: 'NAIL_TECH' },
      { serviceId: 'gel', price: 85, durationMinutes: 75 },
    );
    const acrylic = await service.createTechnicianService(
      { id: 'tech-a', role: 'NAIL_TECH' },
      { serviceId: 'acrylic', price: 120, durationMinutes: 150 },
    );

    expect(gel).toMatchObject({
      price: 85,
      durationMinutes: 75,
      name: 'Gel manicure',
    });
    expect(acrylic).toMatchObject({
      price: 120,
      durationMinutes: 150,
      name: 'Acrylic full set',
    });
    expect(createOffering).toHaveBeenNthCalledWith(1, {
      data: {
        techId: 'tech-a',
        serviceId: 'gel',
        price: 85,
        durationMinutes: 75,
      },
      include: { service: true },
    });
    expect(createOffering).toHaveBeenNthCalledWith(2, {
      data: {
        techId: 'tech-a',
        serviceId: 'acrylic',
        price: 120,
        durationMinutes: 150,
      },
      include: { service: true },
    });
  });

  it('rejects pricing a service for a different technician', async () => {
    await expect(
      service.createTechnicianService(
        { id: 'tech-a', role: 'NAIL_TECH' },
        {
          techId: 'tech-b',
          serviceId: 'gel',
          price: 85,
          durationMinutes: 75,
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(createOffering).not.toHaveBeenCalled();
  });
});
