import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { assertImageUpload, prepareImage } from './image.validation';

const limits = { maxBytes: 2_000_000, maxDimension: 64, thumbnailSize: 16 };

describe('image validation', () => {
  it('rejects a file that is not an image', () => {
    expect(() => assertImageUpload(Buffer.from('hello'), 1000)).toThrow(
      BadRequestException,
    );
  });

  it('rejects an oversized file before decoding it', () => {
    const bytes = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.alloc(50),
    ]);
    expect(() => assertImageUpload(bytes, 20)).toThrow('Image is too large');
  });

  it('compresses a jpeg and builds a thumbnail', async () => {
    const input = await sharp({
      create: {
        width: 80,
        height: 40,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .jpeg()
      .toBuffer();
    const prepared = await prepareImage(input, limits);
    expect(prepared.width).toBeLessThanOrEqual(64);
    expect(prepared.height).toBeLessThanOrEqual(64);
    expect(prepared.thumb.length).toBeGreaterThan(0);
    expect(prepared.full.subarray(0, 3)).toEqual(
      Buffer.from([0xff, 0xd8, 0xff]),
    );
  });

  it('rejects a truncated jpeg', async () => {
    const truncated = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
    await expect(prepareImage(truncated, limits)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
