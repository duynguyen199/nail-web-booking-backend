import { Injectable } from '@nestjs/common';
import { ImageService } from 'src/images/image.service';
import type { PortfolioDesignView } from 'src/images/image.types';

@Injectable()
export class PortfolioService {
  constructor(private readonly images: ImageService) {}

  uploadPortfolio(
    file: { buffer?: Buffer } | undefined,
    techId: string,
    actorId: string,
  ): Promise<PortfolioDesignView> {
    const buffer = file?.buffer ?? Buffer.alloc(0);
    return this.images.uploadPortfolioDesign(actorId, techId, buffer);
  }

  getPortfolioByTechId(techId: string): Promise<PortfolioDesignView[]> {
    return this.images.listPortfolio(techId);
  }
}
