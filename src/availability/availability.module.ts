import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability.service';
import { PrismaModule } from 'src/prisma/prisma.module';
import { AuthModule } from 'src/auth/auth.module';
import { AvailabilityController } from './availability.controller';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [AvailabilityController],
  providers: [AvailabilityService],
})
export class AvailabilityModule {}
