import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { Availability, AvailabilityStatus } from '../types/prisma';
import { CreateAvailabilityDto } from './dto/create-availability.dto';
import { resolveTechnicianUserId } from 'src/scheduling/technician-id';
import { parseInstant } from 'src/scheduling/time-zone';

@Injectable()
export class AvailabilityService {
  constructor(private prismaService: PrismaService) {}
  async create(
    createAvailabilityDto: CreateAvailabilityDto,
  ): Promise<Availability> {
    const techUserId = await resolveTechnicianUserId(
      this.prismaService,
      createAvailabilityDto.techId,
    );
    const tech = await this.prismaService.nailTechProfile.findUnique({
      where: { userId: techUserId },
      include: { user: true },
    });
    if (!tech) {
      throw new NotFoundException(404, 'Tech ID not found');
    }
    if (tech.user.role !== 'NAIL_TECH') {
      throw new ForbiddenException(
        403,
        'Only nail techs can create availability',
      );
    }

    return this.prismaService.availability.create({
      data: {
        techId: techUserId,
        startAt: parseInstant(createAvailabilityDto.startAt),
        endAt: parseInstant(createAvailabilityDto.endAt),
        status: createAvailabilityDto.status,
      },
    });
  }

  async checkOverlap(dto: CreateAvailabilityDto): Promise<Availability | null> {
    const techUserId = await resolveTechnicianUserId(
      this.prismaService,
      dto.techId,
    );
    return this.prismaService.availability.findFirst({
      where: {
        techId: techUserId,
        startAt: { lt: parseInstant(dto.endAt) },
        endAt: { gt: parseInstant(dto.startAt) },
      },
    });
  }
  async findAllStatus() {
    console.log('Querying availabilities with tech include');
    return this.prismaService.availability.findMany({
      include: {
        tech: {
          // ✅ correct relation name
          select: {
            id: true,
            username: true,
            email: true,
            role: true,
            avatarUrl: true,
          },
        },
      },
      orderBy: { startAt: 'asc' },
    });
  }

  findOne(id: number) {
    return `This action returns a #${id} availability`;
  }

  async updateStatus(
    id: string,
    status: AvailabilityStatus,
  ): Promise<Availability> {
    const availability = await this.prismaService.availability.findUnique({
      where: { id },
    });
    if (!availability) {
      throw new NotFoundException(404, 'Availability Not found');
    }

    return this.prismaService.availability.update({
      where: { id },
      data: { status },
    });
  }

  remove(id: number) {
    return `This action removes a #${id} availability`;
  }
}
