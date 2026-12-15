import { Module } from '@nestjs/common';
import { NailTechProfileController } from './nail-tech-profile.controller';
import { NailTechProfileService } from './nail-tech-profile.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { AuthModule } from 'src/auth/auth.module';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [NailTechProfileController],
  providers: [NailTechProfileService],
})
export class NailTechProfileModule {}
