import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NotificationType } from '../types/prisma';
import { extname } from 'path';
import { PrismaService } from 'src/prisma/prisma.service';
import { S3_CLIENT } from 'src/s3/s3.module';
import { PublicPortfolioDesign, toPublicDesign } from './public-design';

const designInclude = {
  technicianService: { include: { service: true } },
} as const;

type Actor = { id: string; role: string };

@Injectable()
export class PortfolioService {
  private bucket = process.env.S3_BUCKET;
  constructor(
    @Inject(S3_CLIENT) private readonly s3: S3Client,
    private prisma: PrismaService,
  ) {}

  async uploadPortfolio(file: Express.Multer.File, techId: string) {
    if (!file) throw new NotFoundException('File is not found');
    const tech = await this.prisma.user.findUnique({ where: { id: techId } });
    if (!tech) throw new NotFoundException('Tech Id not found');
    const key = `portfolio/${techId}/${randomUUID()}${extname(file.originalname)}`;

    //upload to S3/MinIo
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
      }),
    );
    const url = `${process.env.S3_ENDPOINT}/${this.bucket}/${key}`;

    // Save record to DB
    const image = await this.prisma.portfolioImage.create({
      data: { techId, key, url },
      include: designInclude,
    });
    // Create a notification
    await this.prisma.notification.create({
      data: {
        userId: techId,
        type: NotificationType.PORTFOLIO_UPLOAD,
        title: 'New Portfolio Uploaded',
        body: `You uploaded ${file.originalname}`,
      },
    });
    return toPublicDesign(image);
  }

  async getPortfolioByTechId(techId: string): Promise<PublicPortfolioDesign[]> {
    const images = await this.prisma.portfolioImage.findMany({
      where: { techId },
      orderBy: { createdAt: 'desc' },
      include: designInclude,
    });
    return images.map((image) => toPublicDesign(image));
  }

  async linkDesign(
    actor: Actor,
    designId: string,
    technicianServiceId: string | null,
  ): Promise<PublicPortfolioDesign> {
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
      if (!offering)
        throw new NotFoundException('Technician service not found');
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
      return toPublicDesign(updated);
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
