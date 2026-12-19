import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { readImageConfig, type ImageConfig } from './image.config';
import type { ImageStore } from './image.store';
import type { S3ImageStorage } from './image.storage';
import type {
  DesignRow,
  ImagePurpose,
  ImageVisibility,
  PortfolioDesignView,
  StoredImageView,
  StoredRow,
} from './image.types';
import { prepareImage } from './image.validation';
import { referenceUploadBlock } from 'src/scheduling/visit-eligibility';

const MANAGED_PREFIXES = [
  'avatars/',
  'covers/',
  'portfolio/',
  'inspiration/',
  'appointments/',
];

interface DerivativeInput {
  ownerId: string;
  purpose: ImagePurpose;
  visibility: ImageVisibility;
  bucket: string;
  keyPrefix: string;
  buffer: Buffer;
  portfolioImageId: string | null;
  appointmentId: string | null;
}

@Injectable()
export class ImageService {
  constructor(
    private readonly store: ImageStore,
    private readonly storage: S3ImageStorage,
  ) {}

  async uploadAvatar(userId: string, buffer: Buffer): Promise<StoredImageView> {
    await this.requireUser(userId);
    return this.replaceSingleton(userId, 'AVATAR', buffer, `avatars/${userId}`);
  }

  async uploadCover(userId: string, buffer: Buffer): Promise<StoredImageView> {
    await this.requireTech(userId);
    const profile = await this.store.findTechProfile(userId);
    if (!profile) {
      throw new NotFoundException(
        'Create a technician profile before uploading a cover image',
      );
    }
    const created = await this.replaceSingleton(
      userId,
      'COVER',
      buffer,
      `covers/${userId}`,
    );
    return created;
  }

  async uploadPortfolioDesign(
    actorId: string,
    techId: string,
    buffer: Buffer,
  ): Promise<PortfolioDesignView> {
    if (actorId !== techId) {
      throw new ForbiddenException('You can only upload your own portfolio');
    }
    await this.requireTech(actorId);
    const prepared = await prepareImage(buffer, this.limits());
    const id = randomUUID();
    const bucket = this.config().publicBucket;
    const objectKey = `portfolio/${actorId}/${id}.jpg`;
    const thumbnailKey = `portfolio/${actorId}/${id}-thumb.jpg`;
    await this.storage.put(bucket, objectKey, prepared.full, 'image/jpeg');
    let design: DesignRow | null = null;
    try {
      await this.storage.put(
        bucket,
        thumbnailKey,
        prepared.thumb,
        'image/jpeg',
      );
      design = await this.store.createDesign({
        techId: actorId,
        key: objectKey,
        url: this.publicUrl(objectKey),
      });
      const image = await this.store.createImage({
        id,
        ownerId: actorId,
        purpose: 'PORTFOLIO',
        visibility: 'PUBLIC',
        bucket,
        objectKey,
        thumbnailKey,
        contentType: 'image/jpeg',
        byteSize: prepared.full.length,
        width: prepared.width,
        height: prepared.height,
        portfolioImageId: design.id,
        appointmentId: null,
      });
      await this.notifyQuietly(actorId);
      return { ...design, photos: [this.view(image)] };
    } catch (error) {
      if (design) await this.store.deleteDesign(design.id);
      await this.storage.delete(bucket, objectKey);
      await this.storage.delete(bucket, thumbnailKey);
      throw error;
    }
  }

  async addPortfolioPhoto(
    userId: string,
    designId: string,
    buffer: Buffer,
  ): Promise<StoredImageView> {
    await this.requireTech(userId);
    const design = await this.store.findDesign(designId);
    if (!design) throw new NotFoundException('Portfolio design not found');
    if (design.techId !== userId) {
      throw new ForbiddenException(
        'You can only add photos to your own designs',
      );
    }
    const image = await this.putDerivative({
      ownerId: userId,
      purpose: 'PORTFOLIO',
      visibility: 'PUBLIC',
      bucket: this.config().publicBucket,
      keyPrefix: `portfolio/${designId}`,
      buffer,
      portfolioImageId: designId,
      appointmentId: null,
    });
    await this.notifyQuietly(userId);
    return this.view(image);
  }

  async uploadInspiration(
    userId: string,
    buffer: Buffer,
  ): Promise<StoredImageView> {
    const user = await this.requireUser(userId);
    if (user.role !== 'CLIENT') {
      throw new ForbiddenException(
        'Only a client can store inspiration images',
      );
    }
    const image = await this.putDerivative({
      ownerId: userId,
      purpose: 'INSPIRATION',
      visibility: 'PRIVATE',
      bucket: this.privateBucket(),
      keyPrefix: `inspiration/${userId}`,
      buffer,
      portfolioImageId: null,
      appointmentId: null,
    });
    return this.view(image);
  }

  async listInspiration(
    userId: string,
    page?: number,
    limit?: number,
  ): Promise<ImagePage<StoredImageView>> {
    const user = await this.requireUser(userId);
    if (user.role !== 'CLIENT') {
      throw new ForbiddenException('Only a client can view inspiration images');
    }
    return this.pageOwned(userId, 'INSPIRATION', page, limit);
  }

  async listSharedInspiration(
    userId: string,
    page?: number,
    limit?: number,
  ): Promise<ImagePage<StoredImageView>> {
    const account = await this.store.findAccount(userId);
    if (!account || account.role !== 'NAIL_TECH') {
      throw new ForbiddenException(
        'Only a technician can view shared inspiration',
      );
    }
    const window = pageWindow(page, limit);
    const result = await this.store.pageSharedInspiration(
      userId,
      window.skip,
      window.limit,
    );
    return toPage(
      result.rows.map((row) => this.view(row)),
      result.total,
      window,
    );
  }

  async shareInspiration(
    userId: string,
    imageId: string,
    technicianId: string,
  ): Promise<{
    id: string;
    imageId: string;
    technicianId: string;
    createdAt: string;
  }> {
    const image = await this.requireOwned(userId, imageId);
    if (image.purpose !== 'INSPIRATION' || image.visibility !== 'PRIVATE') {
      throw new BadRequestException(
        'Only a private inspiration image can be shared',
      );
    }
    const technician = await this.store.findAccount(technicianId);
    if (
      !technician ||
      technician.role !== 'NAIL_TECH' ||
      technician.accountStatus !== 'ACTIVE' ||
      technician.technicianStatus !== 'APPROVED'
    ) {
      throw new BadRequestException('Choose an approved technician');
    }
    const share = await this.store.saveInspirationShare({
      imageId,
      ownerId: userId,
      technicianId,
    });
    return {
      id: share.id,
      imageId,
      technicianId,
      createdAt: share.createdAt.toISOString(),
    };
  }

  async revokeInspirationShare(
    userId: string,
    imageId: string,
    technicianId: string,
  ): Promise<void> {
    const image = await this.requireOwned(userId, imageId);
    if (image.purpose !== 'INSPIRATION') {
      throw new BadRequestException(
        'Only a private inspiration image can be shared',
      );
    }
    await this.store.revokeInspirationShare(imageId, userId, technicianId);
  }

  async reorderDesignPhotos(
    userId: string,
    designId: string,
    photoIds: string[],
    coverPhotoId?: string,
  ): Promise<void> {
    await this.requireTech(userId);
    const design = await this.store.findDesign(designId);
    if (!design) throw new NotFoundException('Portfolio design not found');
    if (design.techId !== userId) {
      throw new ForbiddenException('You can only update your own portfolio');
    }
    const photos = await this.store.listForDesign(designId);
    const known = new Set(photos.map((photo) => photo.id));
    if (
      photoIds.length !== photos.length ||
      new Set(photoIds).size !== photoIds.length ||
      photoIds.some((id) => !known.has(id))
    ) {
      throw new BadRequestException(
        'photoIds must list every photo on this design once',
      );
    }
    await this.store.setPhotoOrder(photoIds);
    const coverId =
      coverPhotoId ??
      photos.find((photo) => photo.objectKey === design.key)?.id ??
      photoIds[0];
    if (!known.has(coverId)) {
      throw new BadRequestException('Cover photo is not on this design');
    }
    const cover = photos.find((photo) => photo.id === coverId);
    if (!cover) {
      throw new BadRequestException('Cover photo is not on this design');
    }
    await this.store.updateDesign(
      designId,
      cover.objectKey,
      this.publicUrl(cover.objectKey),
    );
  }

  presentStored(image: StoredRow): StoredImageView {
    return this.view(image);
  }

  async uploadAppointmentReference(
    userId: string,
    appointmentId: string,
    buffer: Buffer,
  ): Promise<StoredImageView> {
    const appointment = await this.store.findAppointment(appointmentId);
    if (!appointment) throw new NotFoundException('Appointment not found');
    if (appointment.clientId !== userId) {
      throw new ForbiddenException(
        'Only the client on this appointment can add reference images',
      );
    }
    const blocked = referenceUploadBlock(appointment.status);
    if (blocked) throw new BadRequestException(blocked);
    const image = await this.putDerivative({
      ownerId: userId,
      purpose: 'APPOINTMENT_REFERENCE',
      visibility: 'PRIVATE',
      bucket: this.privateBucket(),
      keyPrefix: `appointments/${appointmentId}`,
      buffer,
      portfolioImageId: null,
      appointmentId,
    });
    return this.view(image);
  }

  async listAppointmentReferences(
    userId: string,
    appointmentId: string,
  ): Promise<StoredImageView[]> {
    const appointment = await this.store.findAppointment(appointmentId);
    if (!appointment) throw new NotFoundException('Appointment not found');
    if (appointment.clientId !== userId && appointment.techId !== userId) {
      const account = await this.store.findAccount(userId);
      if (account?.role !== 'ADMIN') {
        throw new ForbiddenException('You cannot view these reference images');
      }
    }
    const images = await this.store.listForAppointment(appointmentId);
    return images.map((image) => this.view(image));
  }

  async replace(
    userId: string,
    imageId: string,
    buffer: Buffer,
  ): Promise<StoredImageView> {
    const existing = await this.requireOwned(userId, imageId);
    const prepared = await prepareImage(buffer, this.limits());
    const folder = existing.objectKey.includes('/')
      ? existing.objectKey.slice(0, existing.objectKey.lastIndexOf('/'))
      : 'images';
    const objectKey = `${folder}/${randomUUID()}.jpg`;
    const thumbnailKey = `${folder}/${randomUUID()}-thumb.jpg`;
    await this.storage.put(
      existing.bucket,
      objectKey,
      prepared.full,
      'image/jpeg',
    );
    let updated: StoredRow | null = null;
    try {
      await this.storage.put(
        existing.bucket,
        thumbnailKey,
        prepared.thumb,
        'image/jpeg',
      );
      updated = await this.store.updateImage(existing.id, {
        objectKey,
        thumbnailKey,
        byteSize: prepared.full.length,
        width: prepared.width,
        height: prepared.height,
        contentType: 'image/jpeg',
      });
      await this.syncPointers(updated, existing.objectKey);
    } catch (error) {
      if (updated) {
        await this.store.updateImage(existing.id, {
          objectKey: existing.objectKey,
          thumbnailKey: existing.thumbnailKey,
          byteSize: existing.byteSize,
          width: existing.width,
          height: existing.height,
          contentType: existing.contentType,
        });
      }
      await this.storage.delete(existing.bucket, objectKey);
      await this.storage.delete(existing.bucket, thumbnailKey);
      throw error;
    }
    await this.storage.delete(existing.bucket, existing.objectKey);
    await this.storage.delete(existing.bucket, existing.thumbnailKey);
    if (!updated) {
      throw new InternalServerErrorException('Image replacement was not saved');
    }
    return this.view(updated);
  }

  async remove(userId: string, imageId: string): Promise<{ id: string }> {
    const image = await this.requireOwned(userId, imageId);
    if (image.purpose === 'AVATAR') await this.clearAvatar(userId, image);
    if (image.purpose === 'COVER') await this.clearCover(userId, image);
    if (image.purpose === 'PORTFOLIO') await this.promoteDesign(image);
    await this.discard(image);
    return { id: image.id };
  }

  async getMetadata(
    userId: string | undefined,
    imageId: string,
  ): Promise<StoredImageView> {
    const image = await this.requireImage(imageId);
    await this.authorizeRead(userId, image);
    return this.view(image);
  }

  async read(
    userId: string | undefined,
    imageId: string,
    kind: 'full' | 'thumb',
  ): Promise<{
    contentType: string;
    body: Buffer;
    visibility: ImageVisibility;
  }> {
    const image = await this.requireImage(imageId);
    await this.authorizeRead(userId, image);
    const key = kind === 'thumb' ? image.thumbnailKey : image.objectKey;
    const body = await this.storage.get(image.bucket, key);
    return {
      contentType: image.contentType,
      body,
      visibility: image.visibility,
    };
  }

  async listPortfolio(techId: string): Promise<PortfolioDesignView[]> {
    const designs = await this.store.listDesigns(techId);
    const views: PortfolioDesignView[] = [];
    for (const design of designs) {
      const photos = await this.store.listForDesign(design.id);
      views.push({
        ...design,
        photos: photos.map((photo) => this.view(photo)),
      });
    }
    return views;
  }

  async cleanupOrphanedUploads(): Promise<{ deleted: number }> {
    const config = this.config();
    const refs = await this.store.referencedKeys();
    const buckets = [config.publicBucket];
    if (config.privateBucket) buckets.push(config.privateBucket);
    let deleted = 0;
    const now = Date.now();
    for (const bucket of buckets) {
      const objects = await this.storage.list(bucket);
      for (const object of objects) {
        if (!isManagedKey(object.key)) continue;
        const referenced = refs.some(
          (ref) =>
            ref.key === object.key &&
            (ref.bucket === null || ref.bucket === bucket),
        );
        if (referenced) continue;
        const age = object.lastModified
          ? now - object.lastModified.getTime()
          : config.orphanGraceMs;
        if (age < config.orphanGraceMs) continue;
        await this.storage.delete(bucket, object.key);
        deleted += 1;
      }
    }
    return { deleted };
  }

  private async replaceSingleton(
    userId: string,
    purpose: 'AVATAR' | 'COVER',
    buffer: Buffer,
    keyPrefix: string,
  ): Promise<StoredImageView> {
    const previous = await this.store.listForOwnerPurpose(userId, purpose);
    const created = await this.putDerivative({
      ownerId: userId,
      purpose,
      visibility: 'PUBLIC',
      bucket: this.config().publicBucket,
      keyPrefix,
      buffer,
      portfolioImageId: null,
      appointmentId: null,
    });
    try {
      if (purpose === 'AVATAR') await this.pointAvatar(userId, created);
      if (purpose === 'COVER') {
        await this.store.setCoverImageUrl(
          userId,
          this.publicUrl(created.objectKey),
        );
      }
    } catch (error) {
      await this.discard(created);
      throw error;
    }
    for (const image of previous) {
      await this.discard(image);
    }
    return this.view(created);
  }

  private async putDerivative(input: DerivativeInput): Promise<StoredRow> {
    const prepared = await prepareImage(input.buffer, this.limits());
    const id = randomUUID();
    const objectKey = `${input.keyPrefix}/${id}.jpg`;
    const thumbnailKey = `${input.keyPrefix}/${id}-thumb.jpg`;
    await this.storage.put(
      input.bucket,
      objectKey,
      prepared.full,
      'image/jpeg',
    );
    try {
      await this.storage.put(
        input.bucket,
        thumbnailKey,
        prepared.thumb,
        'image/jpeg',
      );
      return await this.store.createImage({
        id,
        ownerId: input.ownerId,
        purpose: input.purpose,
        visibility: input.visibility,
        bucket: input.bucket,
        objectKey,
        thumbnailKey,
        contentType: 'image/jpeg',
        byteSize: prepared.full.length,
        width: prepared.width,
        height: prepared.height,
        portfolioImageId: input.portfolioImageId,
        appointmentId: input.appointmentId,
      });
    } catch (error) {
      await this.storage.delete(input.bucket, objectKey);
      await this.storage.delete(input.bucket, thumbnailKey);
      throw error;
    }
  }

  private async syncPointers(
    updated: StoredRow,
    previousObjectKey: string,
  ): Promise<void> {
    if (updated.purpose === 'AVATAR') {
      await this.pointAvatar(updated.ownerId, updated);
    }
    if (updated.purpose === 'COVER') {
      await this.store.setCoverImageUrl(
        updated.ownerId,
        this.publicUrl(updated.objectKey),
      );
    }
    if (updated.purpose === 'PORTFOLIO' && updated.portfolioImageId) {
      const design = await this.store.findDesign(updated.portfolioImageId);
      if (design && design.key === previousObjectKey) {
        await this.store.updateDesign(
          design.id,
          updated.objectKey,
          this.publicUrl(updated.objectKey),
        );
      }
    }
  }

  private async pointAvatar(userId: string, image: StoredRow): Promise<void> {
    const url = this.publicUrl(image.objectKey);
    await this.store.setAvatarUrl(userId, url);
    const profile = await this.store.findTechProfile(userId);
    if (profile) await this.store.setProfilePictureUrl(userId, url);
  }

  private async clearAvatar(userId: string, image: StoredRow): Promise<void> {
    const url = this.publicUrl(image.objectKey);
    const user = await this.store.findUser(userId);
    if (user?.avatarUrl === url) await this.store.setAvatarUrl(userId, null);
    const profile = await this.store.findTechProfile(userId);
    if (profile?.profilePictureUrl === url) {
      await this.store.setProfilePictureUrl(userId, null);
    }
  }

  private async clearCover(userId: string, image: StoredRow): Promise<void> {
    const url = this.publicUrl(image.objectKey);
    const profile = await this.store.findTechProfile(userId);
    if (profile?.coverImageUrl === url) {
      await this.store.setCoverImageUrl(userId, null);
    }
  }

  private async promoteDesign(image: StoredRow): Promise<void> {
    if (!image.portfolioImageId) return;
    const design = await this.store.findDesign(image.portfolioImageId);
    if (!design || design.key !== image.objectKey) return;
    const others = (await this.store.listForDesign(design.id)).filter(
      (photo) => photo.id !== image.id,
    );
    const next = others[0];
    if (!next) return;
    await this.store.updateDesign(
      design.id,
      next.objectKey,
      this.publicUrl(next.objectKey),
    );
  }

  private async discard(image: StoredRow): Promise<void> {
    await this.store.deleteImage(image.id);
    await this.storage.delete(image.bucket, image.objectKey);
    await this.storage.delete(image.bucket, image.thumbnailKey);
  }

  private async notifyQuietly(userId: string): Promise<void> {
    try {
      await this.store.notifyPortfolioUpload(userId);
    } catch {
      // The photo is already stored. A missed notification does not roll it back.
    }
  }

  private async authorizeRead(
    userId: string | undefined,
    image: StoredRow,
  ): Promise<void> {
    if (image.visibility === 'PUBLIC') return;
    if (!userId) {
      throw new UnauthorizedException('Sign in to view this image');
    }
    if (image.ownerId === userId) return;
    if (image.appointmentId) {
      const appointment = await this.store.findAppointment(image.appointmentId);
      if (
        appointment &&
        (appointment.clientId === userId || appointment.techId === userId)
      ) {
        return;
      }
    }
    const account = await this.store.findAccount(userId);
    if (account?.role === 'ADMIN') return;
    if (await this.store.hasInspirationShare(image.id, userId)) return;
    throw new ForbiddenException('You cannot view this image');
  }

  private async pageOwned(
    userId: string,
    purpose: ImagePurpose,
    page: number | undefined,
    limit: number | undefined,
  ): Promise<ImagePage<StoredImageView>> {
    const window = pageWindow(page, limit);
    const result = await this.store.pageForOwnerPurpose(
      userId,
      purpose,
      window.skip,
      window.limit,
    );
    return toPage(
      result.rows.map((row) => this.view(row)),
      result.total,
      window,
    );
  }

  private async requireOwned(
    userId: string,
    imageId: string,
  ): Promise<StoredRow> {
    const image = await this.requireImage(imageId);
    if (image.ownerId !== userId) {
      throw new ForbiddenException('You cannot change this image');
    }
    return image;
  }

  private async requireImage(imageId: string): Promise<StoredRow> {
    const image = await this.store.findImage(imageId);
    if (!image) throw new NotFoundException('Image not found');
    return image;
  }

  private async requireUser(userId: string) {
    const user = await this.store.findUser(userId);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private async requireTech(userId: string) {
    const user = await this.requireUser(userId);
    if (user.role !== 'NAIL_TECH') {
      throw new ForbiddenException(
        'Only a nail technician can manage these images',
      );
    }
    return user;
  }

  private view(image: StoredRow): StoredImageView {
    const isPublic = image.visibility === 'PUBLIC';
    return {
      id: image.id,
      purpose: image.purpose,
      visibility: image.visibility,
      contentType: image.contentType,
      byteSize: image.byteSize,
      width: image.width,
      height: image.height,
      createdAt: image.createdAt.toISOString(),
      url: isPublic ? this.publicUrl(image.objectKey) : null,
      thumbnailUrl: isPublic ? this.publicUrl(image.thumbnailKey) : null,
      objectKey: image.objectKey,
      thumbnailKey: image.thumbnailKey,
      bucket: image.bucket,
      portfolioImageId: image.portfolioImageId,
      appointmentId: image.appointmentId,
    };
  }

  private publicUrl(key: string): string {
    return `${this.config().publicBase}/${key}`;
  }

  private privateBucket(): string {
    const bucket = this.config().privateBucket;
    if (!bucket) {
      throw new InternalServerErrorException(
        'S3_PRIVATE_BUCKET is not configured',
      );
    }
    return bucket;
  }

  private limits(): ImageConfig {
    return this.config();
  }

  private config(): ImageConfig {
    return readImageConfig();
  }
}

function isManagedKey(key: string): boolean {
  return MANAGED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export interface ImagePage<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

function pageWindow(
  page: number | undefined,
  limit: number | undefined,
): { page: number; limit: number; skip: number } {
  const safePage = page && page > 0 ? Math.floor(page) : 1;
  const safeLimit = Math.min(
    50,
    Math.max(1, limit && limit > 0 ? Math.floor(limit) : 12),
  );
  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
}

function toPage<T>(
  data: T[],
  total: number,
  window: { page: number; limit: number },
): ImagePage<T> {
  return {
    data,
    total,
    page: window.page,
    limit: window.limit,
    totalPages: Math.ceil(total / window.limit),
  };
}
