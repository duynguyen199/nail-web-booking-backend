import { Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { S3Client } from '@aws-sdk/client-s3';

export const S3_CLIENT = 'S3_CLIENT';

@Injectable()
export class S3ClientLifecycle implements OnModuleDestroy {
  readonly client = new S3Client({
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT,
    forcePathStyle:
      String(process.env.S3_FORCE_PATH_STYLE ?? 'true') === 'true',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? '',
      secretAccessKey: process.env.S3_SECRET_KEY ?? '',
    },
    // WHEN_REQUIRED keeps uploads compatible with MinIO and local S3 servers.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  onModuleDestroy(): void {
    this.client.destroy();
  }
}

@Module({
  providers: [
    S3ClientLifecycle,
    {
      provide: S3_CLIENT,
      useFactory: (lifecycle: S3ClientLifecycle) => lifecycle.client,
      inject: [S3ClientLifecycle],
    },
  ],
  exports: [S3_CLIENT],
})
export class S3Module {}
