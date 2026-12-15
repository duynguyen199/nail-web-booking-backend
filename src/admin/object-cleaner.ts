import type { S3Client } from '@aws-sdk/client-s3';
import { readImageConfig } from 'src/images/image.config';
import { S3ImageStorage } from 'src/images/image.storage';
import type { DesignFiles } from './admin.types';

export interface DesignObjectCleaner {
  deleteDesignFiles(files: DesignFiles): Promise<void>;
}

export class S3DesignCleaner implements DesignObjectCleaner {
  private readonly storage: S3ImageStorage;

  constructor(client: S3Client) {
    this.storage = new S3ImageStorage(client);
  }

  async deleteDesignFiles(files: DesignFiles): Promise<void> {
    if (!process.env.S3_ENDPOINT) return;
    let publicBucket: string;
    try {
      publicBucket = readImageConfig().publicBucket;
    } catch {
      // Image storage is not configured, so moderation still removes the database row.
      return;
    }
    await this.safeDelete(publicBucket, files.key);
    for (const photo of files.photos) {
      await this.safeDelete(photo.bucket, photo.objectKey);
      await this.safeDelete(photo.bucket, photo.thumbnailKey);
    }
  }

  private async safeDelete(bucket: string, key: string): Promise<void> {
    if (key.trim() === '') return;
    try {
      await this.storage.delete(bucket, key);
    } catch {
      // The database row is already gone. A later orphan sweep can remove the object.
    }
  }
}
