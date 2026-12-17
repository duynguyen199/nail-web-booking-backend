import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { parseWorkingHours } from 'src/scheduling/working-hours';
import type { UpdateClientProfileDto } from './dto/update-client-profile.dto';
import type { UpdateTechnicianProfileDto } from './dto/update-technician-profile.dto';
import type { CreateNailTechProfileDto } from 'src/nail-tech-profile/dto/create-nail-tech-profile.dto';
import {
  EMPTY_PREFERENCES,
  EMPTY_SOCIAL_LINKS,
  toDesign,
  type ClientProfileView,
  type NailPreferences,
  type ProfileUser,
  type SocialLinks,
  type TechnicianProfileView,
} from './profile.types';
import type {
  ProfileStore,
  TechListWhere,
  TechProfilePatch,
} from './profile.store';

@Injectable()
export class ProfilesService {
  constructor(private readonly db: ProfileStore) {}

  async getClientProfile(userId: string): Promise<ClientProfileView> {
    const user = await this.requireRole(userId, 'CLIENT');
    const profile = await this.db.clientProfile.findUnique({
      where: { userId },
    });
    return this.toClientView(user, profile);
  }

  async updateClientProfile(
    userId: string,
    dto: UpdateClientProfileDto,
  ): Promise<ClientProfileView> {
    const user = await this.requireRole(userId, 'CLIENT');
    const userPatch: {
      email?: string;
      phoneNumber?: string;
      avatarUrl?: string | null;
      emailVerifiedAt?: Date | null;
    } = {};
    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase();
      const existing = await this.db.user.findUnique({ where: { email } });
      if (existing && existing.id !== user.id) {
        throw new ConflictException('Username or email already exists');
      }
      userPatch.email = email;
      if (email !== user.email) {
        userPatch.emailVerifiedAt = null;
      }
    }
    if (dto.phoneNumber !== undefined) {
      userPatch.phoneNumber = dto.phoneNumber;
    }
    if (dto.avatarUrl !== undefined) {
      userPatch.avatarUrl = dto.avatarUrl;
    }
    const savedUser =
      Object.keys(userPatch).length > 0
        ? await this.db.user.update({ where: { id: user.id }, data: userPatch })
        : user;

    const profileData: {
      fullName?: string | null;
      nailPreferences?: NailPreferences;
    } = {};
    if (dto.fullName !== undefined) {
      profileData.fullName = dto.fullName.trim();
    }
    const existing = await this.db.clientProfile.findUnique({
      where: { userId },
    });
    if (dto.nailPreferences !== undefined) {
      profileData.nailPreferences = mergePreferences(
        readPreferences(existing?.nailPreferences),
        dto.nailPreferences,
      );
    }
    const profile =
      Object.keys(profileData).length === 0 && existing
        ? existing
        : existing
          ? await this.db.clientProfile.update({
              where: { userId },
              data: profileData,
            })
          : await this.db.clientProfile.create({
              data: { userId, ...profileData },
            });
    return this.toClientView(savedUser, profile);
  }

  async addFavoriteDesign(
    userId: string,
    designId: string,
  ): Promise<ClientProfileView> {
    await this.requireRole(userId, 'CLIENT');
    const design = await this.db.portfolioImage.findUnique({
      where: { id: designId },
    });
    if (!design) {
      throw new NotFoundException('Design not found');
    }
    const profile = await this.ensureClientProfile(userId);
    try {
      await this.db.clientFavoriteDesign.create({
        data: { clientProfileId: profile.id, portfolioImageId: design.id },
      });
    } catch (error: unknown) {
      if (!isUniqueConflict(error)) {
        throw error;
      }
    }
    return this.getClientProfile(userId);
  }

  async removeFavoriteDesign(
    userId: string,
    designId: string,
  ): Promise<ClientProfileView> {
    await this.requireRole(userId, 'CLIENT');
    const profile = await this.db.clientProfile.findUnique({
      where: { userId },
    });
    const favorite = profile?.favoriteDesigns.find(
      (item) => item.portfolioImage.id === designId,
    );
    if (!profile || !favorite) {
      throw new NotFoundException('Favorite design not found');
    }
    await this.db.clientFavoriteDesign.delete({
      where: {
        clientProfileId_portfolioImageId: {
          clientProfileId: profile.id,
          portfolioImageId: designId,
        },
      },
    });
    return this.getClientProfile(userId);
  }

  async getMyTechnicianProfile(userId: string): Promise<TechnicianProfileView> {
    await this.requireRole(userId, 'NAIL_TECH');
    const profile = await this.db.nailTechProfile.findUnique({
      where: { userId },
    });
    if (!profile) {
      throw new NotFoundException('Nail tech profile not found');
    }
    return this.toTechnicianView(profile);
  }

  async updateMyTechnicianProfile(
    userId: string,
    dto: UpdateTechnicianProfileDto,
  ): Promise<TechnicianProfileView> {
    await this.requireRole(userId, 'NAIL_TECH');
    const existing = await this.db.nailTechProfile.findUnique({
      where: { userId },
    });
    if (!existing) {
      throw new NotFoundException('Nail tech profile not found');
    }
    const data = technicianPatch(dto);
    const profile =
      Object.keys(data).length === 0
        ? existing
        : await this.db.nailTechProfile.update({
            where: { id: existing.id },
            data,
          });
    const user = profile.user ?? existing.user;
    return this.toTechnicianView({ ...profile, user });
  }

  async createTechnicianProfile(
    userId: string,
    dto: CreateNailTechProfileDto,
  ): Promise<TechnicianProfileView> {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }
    if (user.role !== 'NAIL_TECH') {
      throw new ConflictException(`User with ID ${userId} is not a NAIL_TECH`);
    }
    const existing = await this.db.nailTechProfile.findUnique({
      where: { userId },
    });
    if (existing) {
      throw new ConflictException(
        `Nail tech profile for user ${userId} already exists`,
      );
    }
    const created = await this.db.nailTechProfile.create({
      data: {
        userId,
        bio: dto.bio ?? null,
        yearOfExp: dto.yearOfExp,
        ratingAvg: dto.ratingAvg,
        bufferMinutes: dto.bufferMinutes,
        workingHours: parseWorkingHours(dto.workingHours, dto.timeZone ?? null),
        businessName: dto.businessName ?? null,
        description: dto.description ?? null,
        profilePictureUrl: dto.profilePictureUrl ?? null,
        coverImageUrl: dto.coverImageUrl ?? null,
        specialties: dto.specialties ?? [],
        location: dto.location ?? null,
        timeZone: dto.timeZone ?? null,
        socialLinks: dto.socialLinks ?? null,
      },
    });
    return this.toTechnicianView({ ...created, user });
  }

  async listPublicTechnicians(
    page = 1,
    limit = 10,
    sortYearOfExp: 'asc' | 'desc' = 'asc',
    yearOfExp?: number,
  ): Promise<{
    data: TechnicianProfileView[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    const safePage = Math.max(1, Number.isFinite(page) ? page : 1);
    const safeLimit = Math.min(
      50,
      Math.max(1, Number.isFinite(limit) ? limit : 10),
    );
    const direction = sortYearOfExp === 'desc' ? 'desc' : 'asc';
    const where: TechListWhere = {
      user: { technicianStatus: 'APPROVED', accountStatus: 'ACTIVE' },
    };
    if (yearOfExp !== undefined && Number.isFinite(yearOfExp)) {
      where.yearOfExp = { lte: yearOfExp };
    }
    const [rows, total] = await Promise.all([
      this.db.nailTechProfile.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: { yearOfExp: direction },
      }),
      this.db.nailTechProfile.count({ where }),
    ]);
    const data = await Promise.all(
      rows.map((row) => this.toTechnicianView(row)),
    );
    return {
      data,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async getPublicTechnician(id: string): Promise<TechnicianProfileView> {
    const profile = await this.db.nailTechProfile.findUnique({ where: { id } });
    if (
      !profile ||
      profile.user.technicianStatus !== 'APPROVED' ||
      profile.user.accountStatus !== 'ACTIVE'
    ) {
      throw new NotFoundException('Nail tech profile not found');
    }
    return this.toTechnicianView(profile);
  }

  private async requireRole(
    userId: string,
    role: 'CLIENT' | 'NAIL_TECH',
  ): Promise<ProfileUser> {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.role !== role) {
      throw new ForbiddenException(`This profile belongs to a ${role} account`);
    }
    if (user.accountStatus !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active');
    }
    return user;
  }

  private async ensureClientProfile(userId: string) {
    const existing = await this.db.clientProfile.findUnique({
      where: { userId },
    });
    if (existing) {
      return existing;
    }
    return this.db.clientProfile.create({ data: { userId } });
  }

  private toClientView(
    user: ProfileUser,
    profile: {
      id: string;
      fullName: string | null;
      nailPreferences: unknown;
      favoriteDesigns: {
        portfolioImage: {
          id: string;
          url: string;
          techId: string;
          createdAt: Date;
        };
      }[];
    } | null,
  ): ClientProfileView {
    return {
      id: profile?.id ?? null,
      userId: user.id,
      fullName: profile?.fullName ?? null,
      email: user.email,
      phoneNumber: user.phoneNumber,
      avatarUrl: user.avatarUrl,
      emailVerified: user.emailVerifiedAt !== null,
      nailPreferences: readPreferences(profile?.nailPreferences),
      favoriteDesigns: (profile?.favoriteDesigns ?? []).map((item) =>
        toDesign(item.portfolioImage),
      ),
    };
  }

  private async toTechnicianView(profile: {
    id: string;
    userId: string;
    bio: string | null;
    yearOfExp: number;
    bufferMinutes: number;
    workingHours: unknown;
    ratingAvg: number;
    businessName: string | null;
    description: string | null;
    profilePictureUrl: string | null;
    coverImageUrl: string | null;
    specialties: string[];
    location: string | null;
    timeZone: string | null;
    socialLinks: unknown;
    user: ProfileUser;
  }): Promise<TechnicianProfileView> {
    const portfolio = await this.db.portfolioImage.findMany({
      where: { techId: profile.userId },
    });
    return {
      id: profile.id,
      userId: profile.userId,
      username: profile.user.username,
      email: profile.user.email,
      phoneNumber: profile.user.phoneNumber,
      avatarUrl: profile.user.avatarUrl,
      technicianStatus: profile.user.technicianStatus,
      businessName: profile.businessName,
      description: profile.description,
      bio: profile.bio,
      profilePictureUrl: profile.profilePictureUrl,
      coverImageUrl: profile.coverImageUrl,
      yearOfExp: profile.yearOfExp,
      specialties: profile.specialties,
      location: profile.location,
      timeZone: profile.timeZone,
      socialLinks: readSocialLinks(profile.socialLinks),
      bufferMinutes: profile.bufferMinutes,
      workingHours: profile.workingHours,
      ratingAvg: profile.ratingAvg,
      portfolio: portfolio.map(toDesign),
      serviceManagementPath: '/services',
    };
  }
}

function technicianPatch(dto: UpdateTechnicianProfileDto): TechProfilePatch {
  const data: TechProfilePatch = {};
  if (dto.bio !== undefined) data.bio = dto.bio;
  if (dto.yearOfExp !== undefined) data.yearOfExp = dto.yearOfExp;
  if (dto.bufferMinutes !== undefined) data.bufferMinutes = dto.bufferMinutes;
  if (dto.workingHours !== undefined) {
    data.workingHours = parseWorkingHours(
      dto.workingHours,
      dto.timeZone ?? null,
    );
  }
  if (dto.businessName !== undefined) data.businessName = dto.businessName;
  if (dto.description !== undefined) data.description = dto.description;
  if (dto.profilePictureUrl !== undefined) {
    data.profilePictureUrl = dto.profilePictureUrl;
  }
  if (dto.coverImageUrl !== undefined) data.coverImageUrl = dto.coverImageUrl;
  if (dto.specialties !== undefined) data.specialties = dto.specialties;
  if (dto.location !== undefined) data.location = dto.location;
  if (dto.timeZone !== undefined) data.timeZone = dto.timeZone;
  if (dto.socialLinks !== undefined) {
    data.socialLinks = {
      instagram: dto.socialLinks.instagram ?? null,
      facebook: dto.socialLinks.facebook ?? null,
      tiktok: dto.socialLinks.tiktok ?? null,
      website: dto.socialLinks.website ?? null,
    };
  }
  return data;
}

function mergePreferences(
  current: NailPreferences,
  patch: UpdateClientProfileDto['nailPreferences'],
): NailPreferences {
  return {
    shapes: patch?.shapes ?? current.shapes,
    lengths: patch?.lengths ?? current.lengths,
    colors: patch?.colors ?? current.colors,
    notes: patch?.notes !== undefined ? patch.notes : current.notes,
    location: preferenceText(patch?.location, current.location),
    budget: preferenceText(patch?.budget, current.budget),
    occasion: preferenceText(patch?.occasion, current.occasion),
    style: preferenceText(patch?.style, current.style),
    finish: preferenceText(patch?.finish, current.finish),
  };
}

function preferenceText(
  patch: string | undefined,
  current: string | null,
): string | null {
  if (patch === undefined) return current;
  const trimmed = patch.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function readPreferences(value: unknown): NailPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return EMPTY_PREFERENCES;
  }
  const record = value as Record<string, unknown>;
  return {
    shapes: stringList(record.shapes),
    lengths: stringList(record.lengths),
    colors: stringList(record.colors),
    notes: typeof record.notes === 'string' ? record.notes : null,
    location: typeof record.location === 'string' ? record.location : null,
    budget: typeof record.budget === 'string' ? record.budget : null,
    occasion: typeof record.occasion === 'string' ? record.occasion : null,
    style: typeof record.style === 'string' ? record.style : null,
    finish: typeof record.finish === 'string' ? record.finish : null,
  };
}

function readSocialLinks(value: unknown): SocialLinks {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return EMPTY_SOCIAL_LINKS;
  }
  const record = value as Record<string, unknown>;
  return {
    instagram: typeof record.instagram === 'string' ? record.instagram : null,
    facebook: typeof record.facebook === 'string' ? record.facebook : null,
    tiktok: typeof record.tiktok === 'string' ? record.tiktok : null,
    website: typeof record.website === 'string' ? record.website : null,
  };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}
