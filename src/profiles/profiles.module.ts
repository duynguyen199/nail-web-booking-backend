import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { PrismaService } from 'src/prisma/prisma.service';
import { PrismaProfileStore } from './prisma-profile.store';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ProfilesController],
  providers: [
    {
      provide: ProfilesService,
      useFactory: (prisma: PrismaService) =>
        new ProfilesService(new PrismaProfileStore(prisma)),
      inject: [PrismaService],
    },
  ],
  exports: [ProfilesService],
})
export class ProfilesModule {}
