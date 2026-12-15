import { Module } from '@nestjs/common';
import type { S3Client } from '@aws-sdk/client-s3';
import { AuthModule } from 'src/auth/auth.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { S3_CLIENT, S3Module } from 'src/s3/s3.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { DesignReportController } from './design-report.controller';
import { S3DesignCleaner } from './object-cleaner';
import { PrismaAdminStore } from './prisma-admin.store';

@Module({
  imports: [PrismaModule, AuthModule, S3Module],
  controllers: [AdminController, DesignReportController],
  providers: [
    {
      provide: AdminService,
      useFactory: (prisma: PrismaService, s3: S3Client) =>
        new AdminService(new PrismaAdminStore(prisma), new S3DesignCleaner(s3)),
      inject: [PrismaService, S3_CLIENT],
    },
  ],
})
export class AdminModule {}
