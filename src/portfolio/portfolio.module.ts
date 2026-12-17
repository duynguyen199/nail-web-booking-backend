import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { ImageModule } from 'src/images/image.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { DesignController } from './design.controller';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';

@Module({
  imports: [PrismaModule, ImageModule, AuthModule],
  controllers: [PortfolioController, DesignController],
  providers: [PortfolioService],
})
export class PortfolioModule {}
