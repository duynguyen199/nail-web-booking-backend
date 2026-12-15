import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { ImageService } from 'src/images/image.service';
import type { StoredImageView } from 'src/images/image.types';
import { PublicPortfolioDesign, toPublicDesign } from './public-design';

const designInclude = {
  technicianService: { include: { service: true } },
} as const;

type Actor = { id: string; role: string };

export type PublicPortfolioDesignWithPhotos = PublicPortfolioDesign & {
  photos: StoredImageView[];
};

@Injectable()
export class PortfolioService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageService,
  ) {}

  async uploadPortfolio(
    file: { buffer?: Buffer } | undefined,
    techId: string,
    actorId: string,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const created = await this.images.uploadPortfolioDesign(
      actorId,
      techId,
      file?.buffer ?? Buffer.alloc(0),
    );
    return {
      ...toPublicDesign({ ...created, technicianService: null }),
      photos: created.photos,
    };
  }

  async getPortfolioByTechId(
    techId: string,
  ): Promise<PublicPortfolioDesignWithPhotos[]> {
    const [images, listed] = await Promise.all([
      this.prisma.portfolioImage.findMany({
        where: { techId },
        orderBy: { createdAt: 'desc' },
        include: designInclude,
      }),
      this.images.listPortfolio(techId),
    ]);
    const photos = new Map(listed.map((design) => [design.id, design.photos]));
    return images.map((image) => ({
      ...toPublicDesign(image),
      photos: photos.get(image.id) ?? [],
    }));
  }

  async linkDesign(
    actor: Actor,
    designId: string,
    technicianServiceId: string | null,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const image = await this.prisma.portfolioImage.findUnique({
      where: { id: designId },
    });
    if (!image) throw new NotFoundException('Design not found');
    if (actor.role !== 'NAIL_TECH' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('You can only update your own portfolio');
    }
    if (actor.role === 'NAIL_TECH' && image.techId !== actor.id) {
      throw new ForbiddenException('You can only update your own portfolio');
    }

    if (technicianServiceId) {
      const offering = await this.prisma.technicianService.findUnique({
        where: { id: technicianServiceId },
        include: { service: true },
      });
      if (!offering) {
        throw new NotFoundException('Technician service not found');
      }
      if (offering.techId !== image.techId) {
        throw new ForbiddenException(
          'This service belongs to a different technician',
        );
      }
      if (!offering.isActive || !offering.service.isActive) {
        throw new BadRequestException('This service is not available to link');
      }
    }

    try {
      const updated = await this.prisma.portfolioImage.update({
        where: { id: designId },
        data: { technicianServiceId },
        include: designInclude,
      });
      const listed = await this.images.listPortfolio(image.techId);
      const photos =
        listed.find((design) => design.id === designId)?.photos ?? [];
      return { ...toPublicDesign(updated), photos };
    } catch (error) {
      if (isTechnicianOwnershipError(error)) {
        throw new ForbiddenException(
          'This service belongs to a different technician',
        );
      }
      throw error;
    }
  }
}

function isTechnicianOwnershipError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('PortfolioImage_technician_service_same_tech_fkey') ||
    message.includes('23503')
  );
}
