import { PrismaService } from 'src/prisma/prisma.service';
import type { ImageStore } from './image.store';
import type {
  DesignRow,
  ImagePurpose,
  ImageUser,
  NewStoredImage,
  StoredRow,
  TechImageFields,
} from './image.types';

const userSelect = {
  id: true,
  role: true,
  avatarUrl: true,
} as const;

const designSelect = {
  id: true,
  techId: true,
  key: true,
  url: true,
  createdAt: true,
} as const;

interface ImageDatabase {
  user: {
    findUnique(args: {
      where: { id: string };
      select: typeof userSelect;
    }): Promise<ImageUser | null>;
    update(args: {
      where: { id: string };
      data: { avatarUrl: string | null };
    }): Promise<unknown>;
  };
  nailTechProfile: {
    findUnique(args: {
      where: { userId: string };
      select: { profilePictureUrl: true; coverImageUrl: true };
    }): Promise<TechImageFields | null>;
    update(args: {
      where: { userId: string };
      data: {
        profilePictureUrl?: string | null;
        coverImageUrl?: string | null;
      };
    }): Promise<unknown>;
  };
  portfolioImage: {
    findUnique(args: {
      where: { id: string };
      select: typeof designSelect;
    }): Promise<DesignRow | null>;
    findMany(args: {
      where: { techId: string };
      select: typeof designSelect;
      orderBy: { createdAt: 'desc' };
    }): Promise<DesignRow[]>;
    findMany(args: { select: { key: true } }): Promise<Array<{ key: string }>>;
    create(args: {
      data: { techId: string; key: string; url: string };
      select: typeof designSelect;
    }): Promise<DesignRow>;
    update(args: {
      where: { id: string };
      data: { key: string; url: string };
    }): Promise<unknown>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  appointment: {
    findUnique(args: {
      where: { id: string };
      select: { id: true; clientId: true; techId: true };
    }): Promise<{ id: string; clientId: string; techId: string } | null>;
  };
  storedImage: {
    create(args: { data: NewStoredImage }): Promise<StoredRow>;
    update(args: {
      where: { id: string };
      data: Pick<
        StoredRow,
        | 'objectKey'
        | 'thumbnailKey'
        | 'byteSize'
        | 'width'
        | 'height'
        | 'contentType'
      >;
    }): Promise<StoredRow>;
    findUnique(args: { where: { id: string } }): Promise<StoredRow | null>;
    findMany(args: {
      where:
        | { portfolioImageId: string }
        | { ownerId: string; purpose: ImagePurpose };
      orderBy: { createdAt: 'asc' | 'desc' };
    }): Promise<StoredRow[]>;
    findMany(args: {
      select: { bucket: true; objectKey: true; thumbnailKey: true };
    }): Promise<
      Array<{ bucket: string; objectKey: string; thumbnailKey: string }>
    >;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  notification: {
    create(args: {
      data: {
        userId: string;
        type: 'PORTFOLIO_UPLOAD';
        title: string;
        body: string;
      };
    }): Promise<unknown>;
  };
}

export class PrismaImageStore implements ImageStore {
  private readonly db: ImageDatabase;

  constructor(prisma: PrismaService) {
    this.db = prisma as unknown as ImageDatabase;
  }

  findUser(id: string): Promise<ImageUser | null> {
    return this.db.user.findUnique({ where: { id }, select: userSelect });
  }

  async setAvatarUrl(userId: string, url: string | null): Promise<void> {
    await this.db.user.update({
      where: { id: userId },
      data: { avatarUrl: url },
    });
  }

  findTechProfile(userId: string): Promise<TechImageFields | null> {
    return this.db.nailTechProfile.findUnique({
      where: { userId },
      select: { profilePictureUrl: true, coverImageUrl: true },
    });
  }

  async setProfilePictureUrl(
    userId: string,
    url: string | null,
  ): Promise<void> {
    await this.db.nailTechProfile.update({
      where: { userId },
      data: { profilePictureUrl: url },
    });
  }

  async setCoverImageUrl(userId: string, url: string | null): Promise<void> {
    await this.db.nailTechProfile.update({
      where: { userId },
      data: { coverImageUrl: url },
    });
  }

  findDesign(id: string): Promise<DesignRow | null> {
    return this.db.portfolioImage.findUnique({
      where: { id },
      select: designSelect,
    });
  }

  listDesigns(techId: string): Promise<DesignRow[]> {
    return this.db.portfolioImage.findMany({
      where: { techId },
      select: designSelect,
      orderBy: { createdAt: 'desc' },
    });
  }

  createDesign(input: {
    techId: string;
    key: string;
    url: string;
  }): Promise<DesignRow> {
    return this.db.portfolioImage.create({ data: input, select: designSelect });
  }

  async updateDesign(id: string, key: string, url: string): Promise<void> {
    await this.db.portfolioImage.update({ where: { id }, data: { key, url } });
  }

  async deleteDesign(id: string): Promise<void> {
    await this.db.portfolioImage.delete({ where: { id } });
  }

  findAppointment(
    id: string,
  ): Promise<{ id: string; clientId: string; techId: string } | null> {
    return this.db.appointment.findUnique({
      where: { id },
      select: { id: true, clientId: true, techId: true },
    });
  }

  createImage(input: NewStoredImage): Promise<StoredRow> {
    return this.db.storedImage.create({ data: input });
  }

  updateImage(
    id: string,
    patch: Pick<
      StoredRow,
      | 'objectKey'
      | 'thumbnailKey'
      | 'byteSize'
      | 'width'
      | 'height'
      | 'contentType'
    >,
  ): Promise<StoredRow> {
    return this.db.storedImage.update({ where: { id }, data: patch });
  }

  findImage(id: string): Promise<StoredRow | null> {
    return this.db.storedImage.findUnique({ where: { id } });
  }

  listForDesign(portfolioImageId: string): Promise<StoredRow[]> {
    return this.db.storedImage.findMany({
      where: { portfolioImageId },
      orderBy: { createdAt: 'asc' },
    });
  }

  listForOwnerPurpose(
    ownerId: string,
    purpose: ImagePurpose,
  ): Promise<StoredRow[]> {
    return this.db.storedImage.findMany({
      where: { ownerId, purpose },
      orderBy: { createdAt: 'desc' },
    });
  }

  async deleteImage(id: string): Promise<void> {
    await this.db.storedImage.delete({ where: { id } });
  }

  async referencedKeys(): Promise<
    Array<{ bucket: string | null; key: string }>
  > {
    const images = await this.db.storedImage.findMany({
      select: { bucket: true, objectKey: true, thumbnailKey: true },
    });
    const designs = await this.db.portfolioImage.findMany({
      select: { key: true },
    });
    const keys: Array<{ bucket: string | null; key: string }> = [];
    for (const image of images) {
      keys.push({ bucket: image.bucket, key: image.objectKey });
      keys.push({ bucket: image.bucket, key: image.thumbnailKey });
    }
    for (const design of designs) {
      keys.push({ bucket: null, key: design.key });
    }
    return keys;
  }

  async notifyPortfolioUpload(userId: string): Promise<void> {
    await this.db.notification.create({
      data: {
        userId,
        type: 'PORTFOLIO_UPLOAD',
        title: 'Portfolio updated',
        body: 'A portfolio photo was uploaded',
      },
    });
  }
}
