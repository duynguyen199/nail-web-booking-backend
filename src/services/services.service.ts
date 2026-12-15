import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { CreateTechnicianServiceDto } from './dto/create-technician-service.dto';
import { Service } from '../types/prisma';
import { UpdateServiceDto } from './dto/update-service.dto';

export type TechnicianServiceView = {
  id: string;
  techId: string;
  serviceId: string;
  name: string;
  description: string;
  price: number;
  durationMinutes: number;
  isActive: boolean;
};

type Actor = { id: string; role: string };

@Injectable()
export class ServicesService {
  constructor(private prismaService: PrismaService) {}

  async createService(serviceData: CreateServiceDto): Promise<Service> {
    return this.prismaService.service.create({
      data: {
        name: serviceData.name,
        description: serviceData.description,
        durationMinutes: serviceData.durationMinutes,
        price: serviceData.price,
        isActive: serviceData.isActive,
      },
    });
  }
  async getListService(
    page: number = 1,
    limit: number = 10,
    sortPrice: 'asc' | 'desc' = 'asc',
    price?: number,
  ): Promise<{
    data: Service[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const skip = (page - 1) * limit;
    const where = price ? { price: { lte: price } } : {}; // filter by price if provided (lte (lower than equal) for max price)
    const [data, total] = await Promise.all([
      this.prismaService.service.findMany({
        where,
        skip,
        take: limit,
        orderBy: { price: sortPrice },
      }),
      this.prismaService.service.count({ where }),
    ]);
    const totalPages = Math.ceil(total / limit);
    return { data, total, page, limit, totalPages };
  }

  async removeService(id: string): Promise<void> {
    await this.prismaService.service.delete({
      where: { id },
    });
  }
  async updateService(
    id: string,
    serviceData: UpdateServiceDto,
  ): Promise<Service> {
    return this.prismaService.service.update({
      where: { id },
      data: serviceData,
    });
  }

  async createTechnicianService(
    actor: Actor,
    dto: CreateTechnicianServiceDto,
  ): Promise<TechnicianServiceView> {
    if (actor.role !== 'NAIL_TECH' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only a nail tech can price a service');
    }
    const techId = actor.role === 'ADMIN' ? dto.techId : actor.id;
    if (!techId) {
      throw new BadRequestException('techId is required');
    }
    if (actor.role === 'NAIL_TECH' && dto.techId && dto.techId !== actor.id) {
      throw new ForbiddenException('You can only price your own services');
    }

    const tech = await this.prismaService.user.findUnique({
      where: { id: techId },
    });
    if (!tech || tech.role !== 'NAIL_TECH') {
      throw new ForbiddenException('Technician not found');
    }

    const catalog = await this.prismaService.service.findUnique({
      where: { id: dto.serviceId },
    });
    if (!catalog) throw new NotFoundException('Service not found');
    if (!catalog.isActive) {
      throw new BadRequestException('Service is not available');
    }

    try {
      const created = await this.prismaService.technicianService.create({
        data: {
          techId,
          serviceId: dto.serviceId,
          price: dto.price,
          durationMinutes: dto.durationMinutes,
        },
        include: { service: true },
      });
      return toTechnicianServiceView(created);
    } catch (error) {
      if (isUniqueConflict(error)) {
        throw new ConflictException(
          'This technician already priced that service',
        );
      }
      throw error;
    }
  }

  async listTechnicianServices(
    techId: string,
  ): Promise<TechnicianServiceView[]> {
    const rows = await this.prismaService.technicianService.findMany({
      where: { techId },
      include: { service: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => toTechnicianServiceView(row));
  }
}

function toTechnicianServiceView(row: {
  id: string;
  techId: string;
  serviceId: string;
  price: number;
  durationMinutes: number;
  isActive: boolean;
  service: { name: string; description: string };
}): TechnicianServiceView {
  return {
    id: row.id,
    techId: row.techId,
    serviceId: row.serviceId,
    name: row.service.name,
    description: row.service.description,
    price: row.price,
    durationMinutes: row.durationMinutes,
    isActive: row.isActive,
  };
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === 'P2002'
  );
}
