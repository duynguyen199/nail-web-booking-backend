import type {
  ClientProfileRow,
  PortfolioRow,
  ProfileUser,
  TechProfileRow,
} from './profile.types';

export interface UserPatch {
  email?: string;
  phoneNumber?: string;
  avatarUrl?: string | null;
  emailVerifiedAt?: Date | null;
}

export interface TechProfilePatch {
  bio?: string | null;
  yearOfExp?: number;
  bufferMinutes?: number;
  workingHours?: unknown;
  businessName?: string | null;
  description?: string | null;
  profilePictureUrl?: string | null;
  coverImageUrl?: string | null;
  specialties?: string[];
  location?: string | null;
  timeZone?: string | null;
  socialLinks?: unknown;
}

export interface TechProfileCreate extends TechProfilePatch {
  userId: string;
  yearOfExp: number;
  bufferMinutes: number;
  workingHours: unknown;
  ratingAvg: number;
}

export interface ProfileStore {
  user: {
    findUnique(args: {
      where: { id: string } | { email: string };
    }): Promise<ProfileUser | null>;
    update(args: {
      where: { id: string };
      data: UserPatch;
    }): Promise<ProfileUser>;
  };
  nailTechProfile: {
    findUnique(args: {
      where: { id: string } | { userId: string };
    }): Promise<(TechProfileRow & { user: ProfileUser }) | null>;
    findMany(args: {
      where: TechListWhere;
      skip: number;
      take: number;
      orderBy: { yearOfExp: 'asc' | 'desc' };
    }): Promise<Array<TechProfileRow & { user: ProfileUser }>>;
    count(args: { where: TechListWhere }): Promise<number>;
    create(args: { data: TechProfileCreate }): Promise<TechProfileRow>;
    update(args: {
      where: { id: string };
      data: TechProfilePatch;
    }): Promise<TechProfileRow>;
  };
  portfolioImage: {
    findMany(args: { where: { techId: string } }): Promise<PortfolioRow[]>;
    findUnique(args: { where: { id: string } }): Promise<PortfolioRow | null>;
  };
  clientProfile: {
    findUnique(args: {
      where: { userId: string };
    }): Promise<ClientProfileRow | null>;
    create(args: {
      data: {
        userId: string;
        fullName?: string | null;
        nailPreferences?: unknown;
      };
    }): Promise<ClientProfileRow>;
    update(args: {
      where: { userId: string };
      data: { fullName?: string | null; nailPreferences?: unknown };
    }): Promise<ClientProfileRow>;
  };
  clientFavoriteDesign: {
    create(args: {
      data: { clientProfileId: string; portfolioImageId: string };
    }): Promise<void>;
    delete(args: {
      where: {
        clientProfileId_portfolioImageId: {
          clientProfileId: string;
          portfolioImageId: string;
        };
      };
    }): Promise<void>;
  };
}

export interface TechListWhere {
  yearOfExp?: { lte: number };
  user: {
    technicianStatus: 'APPROVED';
    accountStatus: 'ACTIVE';
  };
}
