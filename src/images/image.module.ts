import { Module } from '@nestjs/common';
import type { S3Client } from '@aws-sdk/client-s3';
import { AuthModule } from 'src/auth/auth.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { S3_CLIENT, S3Module } from 'src/s3/s3.module';
import { ImageController } from './image.controller';
import { ImageService } from './image.service';
import { PrismaImageStore } from './prisma-image.store';
import { S3ImageStorage } from './image.storage';
import { OptionalJwtAuthGuard } from './optional-jwt.guard';

@Module({
  imports: [PrismaModule, S3Module, AuthModule],
  controllers: [ImageController],
  providers: [
    OptionalJwtAuthGuard,
    {
      provide: ImageService,
      useFactory: (prisma: PrismaService, s3: S3Client) =>
        new ImageService(new PrismaImageStore(prisma), new S3ImageStorage(s3)),
      inject: [PrismaService, S3_CLIENT],
    },
  ],
  exports: [ImageService],
})
export class ImageModule {}
