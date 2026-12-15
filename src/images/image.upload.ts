import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  type NestInterceptor,
  type Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage, MulterError } from 'multer';

const EIGHT_MB = 8 * 1024 * 1024;

export function imageFileInterceptor(): Type<NestInterceptor> {
  return FileInterceptor('file', {
    storage: memoryStorage(),
    limits: { fileSize: EIGHT_MB },
  });
}

@Catch(MulterError)
export class ImageUploadExceptionFilter implements ExceptionFilter {
  catch(exception: MulterError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const message =
      exception.code === 'LIMIT_FILE_SIZE'
        ? 'Image is too large'
        : 'Image upload failed';
    response.status(400).json({ statusCode: 400, message });
  }
}

export function fileBuffer(file: { buffer?: Buffer } | undefined): Buffer {
  if (!file?.buffer || file.buffer.length === 0) {
    return Buffer.alloc(0);
  }
  return file.buffer;
}
