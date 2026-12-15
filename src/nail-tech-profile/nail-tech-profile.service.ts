import { Injectable } from '@nestjs/common';
import { ProfilesService } from 'src/profiles/profiles.service';
import type { TechnicianProfileView } from 'src/profiles/profile.types';
import { CreateNailTechProfileDto } from './dto/create-nail-tech-profile.dto';

@Injectable()
export class NailTechProfileService {
  constructor(private readonly profiles: ProfilesService) {}

  createNailTechProfile(
    userId: string,
    dto: CreateNailTechProfileDto,
  ): Promise<TechnicianProfileView> {
    return this.profiles.createTechnicianProfile(userId, dto);
  }

  getAllTech(
    page = 1,
    limit = 10,
    sortYearOfExp: 'asc' | 'desc' = 'asc',
    yearOfExp?: number,
  ) {
    return this.profiles.listPublicTechnicians(
      page,
      limit,
      sortYearOfExp,
      yearOfExp,
    );
  }

  getTechById(id: string): Promise<TechnicianProfileView> {
    return this.profiles.getPublicTechnician(id);
  }
}
