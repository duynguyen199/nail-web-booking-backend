import type {
  AccountStatusName,
  PublicUser,
  TechnicianStatusName,
  UserRoleName,
} from 'src/auth/auth.types';

export const AUDIT_ACTIONS = [
  'TECHNICIAN_APPROVED',
  'TECHNICIAN_REJECTED',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_REACTIVATED',
  'CATEGORY_CREATED',
  'CATEGORY_UPDATED',
  'CATEGORY_DELETED',
  'SERVICE_CATEGORY_ASSIGNED',
  'DESIGN_REPORTED',
  'DESIGN_REPORT_DISMISSED',
  'DESIGN_REMOVED',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export type ReportStatus = 'OPEN' | 'DISMISSED' | 'REMOVED';

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  phoneNumber: string;
  role: UserRoleName;
  avatarUrl: string | null;
  emailVerifiedAt: Date | null;
  accountStatus: AccountStatusName;
  technicianStatus: TechnicianStatusName | null;
  mfaEnabled: boolean;
  createdAt: Date;
}

export interface Page<T> {
  data: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface UserSearch {
  q?: string;
  role?: UserRoleName;
  accountStatus?: AccountStatusName;
  technicianStatus?: TechnicianStatusName;
  page?: number;
  limit?: number;
}

export interface CategoryRow {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  serviceCount: number;
  createdAt: string;
}

export interface CategoryInput {
  name: string;
  description?: string;
}

export interface CategoryPatch {
  name?: string;
  description?: string | null;
  isActive?: boolean;
}

export interface CategorySearch {
  q?: string;
  page?: number;
  limit?: number;
}

export interface ReportRow {
  id: string;
  portfolioImageId: string;
  designUrl: string;
  designKey: string;
  techId: string;
  designAvailable: boolean;
  reporterId: string;
  reporterUsername: string;
  reason: string;
  status: ReportStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ReportSearch {
  status?: ReportStatus;
  page?: number;
  limit?: number;
}

export interface AuditRow {
  id: string;
  actorId: string;
  actorUsername: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetUserId: string | null;
  targetUsername: string | null;
  targetName: string | null;
  metadata: Record<string, string | null> | null;
  createdAt: string;
}

export interface AuditSearch {
  action?: string;
  page?: number;
  limit?: number;
}

export interface DesignFiles {
  key: string;
  photos: Array<{ bucket: string; objectKey: string; thumbnailKey: string }>;
}

export interface StoredDesign {
  id: string;
  techId: string;
  key: string;
  url: string;
  files: DesignFiles;
}

export type UserView = PublicUser;
