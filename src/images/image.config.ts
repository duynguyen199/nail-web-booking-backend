import { InternalServerErrorException } from '@nestjs/common';

const EIGHT_MB = 8 * 1024 * 1024;

export interface ImageConfig {
  publicBucket: string;
  privateBucket: string | null;
  publicBase: string;
  maxBytes: number;
  maxDimension: number;
  thumbnailSize: number;
  orphanGraceMs: number;
}

export function readImageConfig(
  env: NodeJS.ProcessEnv = process.env,
): ImageConfig {
  const endpoint = env.S3_ENDPOINT?.replace(/\/$/, '');
  const publicBucket = env.S3_PUBLIC_BUCKET || env.S3_BUCKET;
  if (!endpoint || !publicBucket) {
    throw new InternalServerErrorException(
      'S3_ENDPOINT and S3_PUBLIC_BUCKET or S3_BUCKET are not configured',
    );
  }
  const requestedMax = positiveInt(env.IMAGE_MAX_BYTES, 5_000_000);
  return {
    publicBucket,
    privateBucket: env.S3_PRIVATE_BUCKET || null,
    publicBase: (
      env.S3_PUBLIC_BASE_URL || `${endpoint}/${publicBucket}`
    ).replace(/\/$/, ''),
    maxBytes: Math.min(requestedMax, EIGHT_MB),
    maxDimension: positiveInt(env.IMAGE_MAX_DIMENSION, 1600),
    thumbnailSize: positiveInt(env.IMAGE_THUMBNAIL_SIZE, 320),
    orphanGraceMs: positiveInt(env.IMAGE_ORPHAN_GRACE_SECONDS, 3600) * 1000,
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new InternalServerErrorException(
      'Image settings must be whole numbers',
    );
  }
  return parsed;
}
