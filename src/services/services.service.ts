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
import { UpdateTechnicianServiceDto } from './dto/update-technician-service.dto';
import { Prisma } from 'generated/prisma';
import { resolveTechnicianUserId } from 'src/scheduling/technician-id';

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

  async createService(
    serviceData: CreateServiceDto,
    actorId?: string,
  ): Promise<Service> {
    const created = await this.prismaService.service.create({
      data: {
        name: serviceData.name,
        description: serviceData.description,
        durationMinutes: serviceData.durationMinutes,
        price: serviceData.price,
        isActive: serviceData.isActive,
      },
    });
    await this.audit(actorId, 'SERVICE_CREATED', created.id, {
      name: created.name,
    });
    return created;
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

  async removeService(id: string, actorId?: string): Promise<void> {
    await this.prismaService.service.delete({
      where: { id },
    });
    await this.audit(actorId, 'SERVICE_DELETED', id);
  }
  async updateService(
    id: string,
    serviceData: UpdateServiceDto,
    actorId?: string,
  ): Promise<Service> {
    const updated = await this.prismaService.service.update({
      where: { id },
      data: serviceData,
    });
    await this.audit(actorId, 'SERVICE_UPDATED', id, {
      name: updated.name,
      price: updated.price,
      durationMinutes: updated.durationMinutes,
    });
    return updated;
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
    const userId = await resolveTechnicianUserId(this.prismaService, techId);
    const rows = await this.prismaService.technicianService.findMany({
      where: { techId: userId },
      include: { service: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => toTechnicianServiceView(row));
  }

  async updateTechnicianService(
    actor: Actor,
    id: string,
    dto: UpdateTechnicianServiceDto,
  ): Promise<TechnicianServiceView> {
    const existing = await this.ownedOffering(actor, id);
    const updated = await this.prismaService.technicianService.update({
      where: { id: existing.id },
      data: {
        price: dto.price,
        durationMinutes: dto.durationMinutes,
        isActive: dto.isActive,
      },
      include: { service: true },
    });
    return toTechnicianServiceView(updated);
  }

  async removeTechnicianService(actor: Actor, id: string): Promise<void> {
    const existing = await this.ownedOffering(actor, id);
    await this.prismaService.$transaction([
      this.prismaService.portfolioImage.updateMany({
        where: { technicianServiceId: existing.id },
        data: { technicianServiceId: null },
      }),
      this.prismaService.technicianService.delete({
        where: { id: existing.id },
      }),
    ]);
  }

  private async ownedOffering(actor: Actor, id: string) {
    if (actor.role !== 'NAIL_TECH' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only a nail tech can price a service');
    }
    const existing = await this.prismaService.technicianService.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Technician service not found');
    if (actor.role === 'NAIL_TECH' && existing.techId !== actor.id) {
      throw new ForbiddenException('You can only price your own services');
    }
    return existing;
  }

  private async audit(
    actorId: string | undefined,
    action: string,
    targetId: string,
    metadata?: Prisma.InputJsonObject,
  ): Promise<void> {
    if (!actorId) return;
    await this.prismaService.adminAuditLog.create({
      data: {
        actorId,
        recordedActorId: actorId,
        action,
        targetType: 'Service',
        targetId,
        metadata: metadata ?? undefined,
      },
    });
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
