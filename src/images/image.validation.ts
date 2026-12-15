import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import type { PreparedImage } from './image.types';

export interface ImageLimits {
  maxBytes: number;
  maxDimension: number;
  thumbnailSize: number;
}

export function assertImageUpload(buffer: Buffer, maxBytes: number): void {
  if (buffer.length === 0) {
    throw new BadRequestException('Image file is required');
  }
  if (buffer.length > maxBytes) {
    throw new BadRequestException('Image is too large');
  }
  if (!isJpeg(buffer) && !isPng(buffer) && !isWebp(buffer)) {
    throw new BadRequestException('Image must be a JPEG, PNG, or WebP file');
  }
}

export async function prepareImage(
  buffer: Buffer,
  limits: ImageLimits,
): Promise<PreparedImage> {
  assertImageUpload(buffer, limits.maxBytes);
  try {
    const source = sharp(buffer, {
      failOn: 'error',
      limitInputPixels: 40_000_000,
      animated: false,
    });
    const meta = await source.metadata();
    if (
      meta.format !== 'jpeg' &&
      meta.format !== 'png' &&
      meta.format !== 'webp'
    ) {
      throw new BadRequestException('Image must be a JPEG, PNG, or WebP file');
    }
    if (!meta.width || !meta.height) {
      throw new BadRequestException('Image could not be read');
    }
    const full = await source
      .clone()
      .rotate()
      .resize({
        width: limits.maxDimension,
        height: limits.maxDimension,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 80 })
      .toBuffer();
    const thumb = await source
      .clone()
      .rotate()
      .resize({
        width: limits.thumbnailSize,
        height: limits.thumbnailSize,
        fit: 'cover',
      })
      .jpeg({ quality: 70 })
      .toBuffer();
    const saved = await sharp(full).metadata();
    if (
      !saved.width ||
      !saved.height ||
      full.length === 0 ||
      thumb.length === 0
    ) {
      throw new BadRequestException('Image could not be read');
    }
    return { full, thumb, width: saved.width, height: saved.height };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('Image could not be read');
  }
}

function isJpeg(buffer: Buffer): boolean {
  return (
    buffer.length >= 3 &&
    buffer.readUInt8(0) === 0xff &&
    buffer.readUInt8(1) === 0xd8 &&
    buffer.readUInt8(2) === 0xff
  );
}

function isPng(buffer: Buffer): boolean {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return (
    buffer.length >= png.length && buffer.subarray(0, png.length).equals(png)
  );
}

function isWebp(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}
