import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { NotFoundException } from '@nestjs/common';

export interface ListedObject {
  key: string;
  lastModified?: Date;
}

interface ByteSource {
  transformToByteArray(): Promise<Uint8Array>;
}

export class S3ImageStorage {
  constructor(private readonly client: S3Client) {}

  async put(
    bucket: string,
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
      }),
    );
  }

  async get(bucket: string, key: string): Promise<Buffer> {
    try {
      const output = await this.client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key }),
      );
      if (!isByteSource(output.Body)) {
        throw new NotFoundException('Image file is missing');
      }
      return Buffer.from(await output.Body.transformToByteArray());
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      if (isMissingObject(error)) {
        throw new NotFoundException('Image file is missing');
      }
      throw error;
    }
  }

  async delete(bucket: string, key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key }),
      );
    } catch (error) {
      if (!isMissingObject(error)) throw error;
    }
  }

  async list(bucket: string): Promise<ListedObject[]> {
    const objects: ListedObject[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          ContinuationToken: token,
        }),
      );
      for (const item of page.Contents ?? []) {
        if (item.Key) {
          objects.push({ key: item.Key, lastModified: item.LastModified });
        }
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects;
  }
}

function isByteSource(value: unknown): value is ByteSource {
  if (typeof value !== 'object' || value === null) return false;
  if (!('transformToByteArray' in value)) return false;
  return typeof value.transformToByteArray === 'function';
}

function isMissingObject(error: unknown): boolean {
  const name = errorName(error);
  if (name === 'NotFound' || name === 'NoSuchKey') return true;
  return statusCode(error) === 404;
}

function errorName(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return '';
  }
  return typeof error.name === 'string' ? error.name : '';
}

function statusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) {
    return undefined;
  }
  const metadata: unknown = error.$metadata;
  if (
    typeof metadata !== 'object' ||
    metadata === null ||
    !('httpStatusCode' in metadata)
  ) {
    return undefined;
  }
  return typeof metadata.httpStatusCode === 'number'
    ? metadata.httpStatusCode
    : undefined;
}
