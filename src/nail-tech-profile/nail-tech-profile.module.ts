import { Module } from '@nestjs/common';
import { ProfilesModule } from 'src/profiles/profiles.module';
import { NailTechProfileController } from './nail-tech-profile.controller';
import { NailTechProfileService } from './nail-tech-profile.service';

@Module({
  imports: [ProfilesModule],
  controllers: [NailTechProfileController],
  providers: [NailTechProfileService],
})
export class NailTechProfileModule {}
