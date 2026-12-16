export interface NailPreferences {
  shapes: string[];
  lengths: string[];
  colors: string[];
  notes: string | null;
  location: string | null;
  budget: string | null;
  occasion: string | null;
  style: string | null;
  finish: string | null;
}

export interface SocialLinks {
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  website: string | null;
}

export interface PortfolioDesignSummary {
  id: string;
  url: string;
  techId: string;
  createdAt: string;
}

export interface ClientProfileView {
  id: string | null;
  userId: string;
  fullName: string | null;
  email: string;
  phoneNumber: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  nailPreferences: NailPreferences;
  favoriteDesigns: PortfolioDesignSummary[];
}

export interface TechnicianProfileView {
  id: string;
  userId: string;
  username: string;
  email: string;
  phoneNumber: string;
  avatarUrl: string | null;
  technicianStatus: string | null;
  businessName: string | null;
  description: string | null;
  bio: string | null;
  profilePictureUrl: string | null;
  coverImageUrl: string | null;
  yearOfExp: number;
  specialties: string[];
  location: string | null;
  timeZone: string | null;
  socialLinks: SocialLinks;
  bufferMinutes: number;
  workingHours: unknown;
  ratingAvg: number;
  portfolio: PortfolioDesignSummary[];
  serviceManagementPath: '/services';
}

export interface ProfileUser {
  id: string;
  username: string;
  email: string;
  phoneNumber: string;
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
  avatarUrl: string | null;
  emailVerifiedAt: Date | null;
  accountStatus: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
  technicianStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED' | null;
}

export interface PortfolioRow {
  id: string;
  url: string;
  techId: string;
  createdAt: Date;
}

export interface TechProfileRow {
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
  user?: ProfileUser;
}

export interface FavoriteRow {
  portfolioImage: PortfolioRow;
}

export interface ClientProfileRow {
  id: string;
  userId: string;
  fullName: string | null;
  nailPreferences: unknown;
  favoriteDesigns: FavoriteRow[];
}

export const EMPTY_PREFERENCES: NailPreferences = {
  shapes: [],
  lengths: [],
  colors: [],
  notes: null,
  location: null,
  budget: null,
  occasion: null,
  style: null,
  finish: null,
};

export const EMPTY_SOCIAL_LINKS: SocialLinks = {
  instagram: null,
  facebook: null,
  tiktok: null,
  website: null,
};

export function toDesign(row: PortfolioRow): PortfolioDesignSummary {
  return {
    id: row.id,
    url: row.url,
    techId: row.techId,
    createdAt: row.createdAt.toISOString(),
  };
}
