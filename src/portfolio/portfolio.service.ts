import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { PrismaService } from 'src/prisma/prisma.service';
import { ImageService } from 'src/images/image.service';
import type { StoredImageView } from 'src/images/image.types';
import { UpdateDesignDto } from './dto/update-design.dto';
import { ExploreDesignsQuery } from './dto/explore-designs.query';
import {
  DesignPublicationName,
  PublicPortfolioDesign,
  toPublicDesign,
} from './public-design';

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
        where: {
          techId,
          publication: 'PUBLISHED',
          audience: 'PUBLIC',
          deletedAt: null,
        },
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

  async listMine(actor: Actor): Promise<PublicPortfolioDesignWithPhotos[]> {
    this.assertDesigner(actor);
    const images = await this.prisma.portfolioImage.findMany({
      where: { techId: actor.id, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      include: designInclude,
    });
    return this.withPhotos(actor.id, images);
  }

  async updateDesign(
    actor: Actor,
    designId: string,
    dto: UpdateDesignDto,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const image = await this.ownedDesign(actor, designId);
    const data: Prisma.PortfolioImageUpdateInput = {};
    assignText(data, 'name', dto.name);
    assignText(data, 'description', dto.description);
    assignText(data, 'shape', dto.shape, true);
    assignText(data, 'length', dto.length, true);
    assignText(data, 'technique', dto.technique, true);
    assignText(data, 'finish', dto.finish, true);
    assignText(data, 'style', dto.style, true);
    assignText(data, 'occasion', dto.occasion, true);
    if (dto.colors !== undefined) {
      data.colors = dto.colors
        .map((color) => color.trim().toLowerCase())
        .filter((color) => color.length > 0);
    }
    if (dto.publication !== undefined) {
      data.publication = dto.publication;
    }
    if (dto.audience !== undefined) {
      data.audience = dto.audience;
    }
    const updated = await this.prisma.portfolioImage.update({
      where: { id: image.id },
      data,
      include: designInclude,
    });
    return this.oneWithPhotos(updated);
  }

  async setPublication(
    actor: Actor,
    designId: string,
    publication: DesignPublicationName,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const image = await this.ownedDesign(actor, designId);
    const updated = await this.prisma.portfolioImage.update({
      where: { id: image.id },
      data: { publication },
      include: designInclude,
    });
    return this.oneWithPhotos(updated);
  }

  async deleteDesign(
    actor: Actor,
    designId: string,
  ): Promise<{ id: string; deletedAt: string }> {
    const image = await this.ownedDesign(actor, designId);
    const deletedAt = new Date();
    await this.prisma.portfolioImage.update({
      where: { id: image.id },
      data: { deletedAt },
    });
    return { id: image.id, deletedAt: deletedAt.toISOString() };
  }

  async reorderPhotos(
    actor: Actor,
    designId: string,
    photoIds: string[],
    coverPhotoId?: string,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const image = await this.ownedDesign(actor, designId);
    await this.images.reorderDesignPhotos(
      image.techId,
      image.id,
      photoIds,
      coverPhotoId,
    );
    return this.reload(image.id);
  }

  async explore(query: ExploreDesignsQuery): Promise<{
    data: PublicPortfolioDesignWithPhotos[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 12;
    const where: Prisma.PortfolioImageWhereInput = {
      publication: 'PUBLISHED',
      audience: 'PUBLIC',
      deletedAt: null,
    };
    if (query.shape) where.shape = query.shape.trim().toLowerCase();
    if (query.length) where.length = query.length.trim().toLowerCase();
    if (query.color) where.colors = { has: query.color.trim().toLowerCase() };
    if (query.category) {
      const category = query.category.trim();
      where.technicianService = {
        isActive: true,
        service: {
          isActive: true,
          OR: [
            { name: { equals: category, mode: 'insensitive' } },
            {
              category: {
                is: { name: { equals: category, mode: 'insensitive' } },
              },
            },
          ],
        },
      };
    }
    const orderBy = exploreOrder(query.sort);
    const [total, rows] = await Promise.all([
      this.prisma.portfolioImage.count({ where }),
      this.prisma.portfolioImage.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: {
          ...designInclude,
          photos: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        },
      }),
    ]);
    return {
      data: rows.map((row) => ({
        ...toPublicDesign(row),
        photos: row.photos.map((photo) => this.images.presentStored(photo)),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  private assertDesigner(actor: Actor): void {
    if (actor.role !== 'NAIL_TECH' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('You can only update your own portfolio');
    }
  }

  private async ownedDesign(actor: Actor, designId: string) {
    this.assertDesigner(actor);
    const image = await this.prisma.portfolioImage.findUnique({
      where: { id: designId },
    });
    if (!image || image.deletedAt) {
      throw new NotFoundException('Design not found');
    }
    if (actor.role !== 'ADMIN' && image.techId !== actor.id) {
      throw new ForbiddenException('You can only update your own portfolio');
    }
    return image;
  }

  private async reload(
    designId: string,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const updated = await this.prisma.portfolioImage.findUnique({
      where: { id: designId },
      include: designInclude,
    });
    if (!updated) throw new NotFoundException('Design not found');
    return this.oneWithPhotos(updated);
  }

  private async oneWithPhotos(
    image: Prisma.PortfolioImageGetPayload<{ include: typeof designInclude }>,
  ): Promise<PublicPortfolioDesignWithPhotos> {
    const [design] = await this.withPhotos(image.techId, [image]);
    return design;
  }

  private async withPhotos(
    techId: string,
    images: Array<
      Prisma.PortfolioImageGetPayload<{ include: typeof designInclude }>
    >,
  ): Promise<PublicPortfolioDesignWithPhotos[]> {
    const listed = await this.images.listPortfolio(techId);
    const photos = new Map(listed.map((design) => [design.id, design.photos]));
    return images.map((image) => ({
      ...toPublicDesign(image),
      photos: photos.get(image.id) ?? [],
    }));
  }
}

function assignText(
  data: Prisma.PortfolioImageUpdateInput,
  key:
    | 'name'
    | 'description'
    | 'shape'
    | 'length'
    | 'technique'
    | 'finish'
    | 'style'
    | 'occasion',
  value: string | undefined,
  lowercase = false,
): void {
  if (value === undefined) return;
  const trimmed = value.trim();
  data[key] =
    trimmed.length === 0 ? null : lowercase ? trimmed.toLowerCase() : trimmed;
}

function exploreOrder(
  sort: ExploreDesignsQuery['sort'],
): Prisma.PortfolioImageOrderByWithRelationInput {
  if (sort === 'oldest') return { createdAt: 'asc' };
  if (sort === 'price_asc') return { technicianService: { price: 'asc' } };
  if (sort === 'price_desc') return { technicianService: { price: 'desc' } };
  return { createdAt: 'desc' };
}

function isTechnicianOwnershipError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('PortfolioImage_technician_service_same_tech_fkey') ||
    message.includes('23503')
  );
}
