export type AccountStatusName = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
export type TechnicianStatusName =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type UserRoleName = 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
export type TokenPurposeName = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

export interface AuthUser {
  id: string;
  username: string;
  password: string;
  email: string;
  phoneNumber: string;
  role: UserRoleName;
  avatarUrl: string | null;
  emailVerifiedAt: Date | null;
  accountStatus: AccountStatusName;
  technicianStatus: TechnicianStatusName | null;
  mfaEnabled?: boolean;
  mfaSecret?: string | null;
  createdAt: Date;
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  phoneNumber: string;
  role: UserRoleName;
  avatarUrl: string | null;
  accountStatus: AccountStatusName;
  technicianStatus: TechnicianStatusName | null;
  emailVerified: boolean;
  mfaEnabled: boolean;
  createdAt: string;
}

export interface RefreshRow {
  id: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  createdAt: Date;
  user?: AuthUser;
}

export interface OneTimeRow {
  id: string;
  userId: string;
  purpose: TokenPurposeName;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  user?: AuthUser;
}

export interface AuthDatabase {
  user: {
    create(args: { data: UserCreate }): Promise<AuthUser>;
    findUnique(args: {
      where: { id: string } | { username: string } | { email: string };
    }): Promise<AuthUser | null>;
    findFirst(args: {
      where: { OR: Array<{ username: string } | { email: string }> };
    }): Promise<AuthUser | null>;
    update(args: { where: { id: string }; data: UserPatch }): Promise<AuthUser>;
  };
  refreshSession: {
    create(args: { data: RefreshCreate }): Promise<RefreshRow>;
    findUnique(args: {
      where: { tokenHash: string };
      include: { user: true };
    }): Promise<(RefreshRow & { user: AuthUser }) | null>;
    updateMany(args: {
      where: {
        id?: string;
        userId?: string;
        familyId?: string;
        revokedAt: null;
      };
      data: { revokedAt: Date; replacedById?: string };
    }): Promise<{ count: number }>;
    delete(args: { where: { id: string } }): Promise<RefreshRow>;
  };
  oneTimeToken: {
    create(args: { data: OneTimeCreate }): Promise<OneTimeRow>;
    findUnique(args: {
      where: { tokenHash: string };
      include: { user: true };
    }): Promise<(OneTimeRow & { user: AuthUser }) | null>;
    updateMany(args: {
      where: {
        id?: string;
        userId?: string;
        purpose?: TokenPurposeName;
        usedAt: null;
      };
      data: { usedAt: Date };
    }): Promise<{ count: number }>;
  };
  adminAuditLog: {
    create(args: { data: AuditCreate }): Promise<unknown>;
  };
  mfaRecoveryCode: {
    deleteMany(args: { where: { userId: string } }): Promise<{ count: number }>;
    createMany(args: {
      data: Array<{ userId: string; codeHash: string }>;
    }): Promise<{ count: number }>;
    updateMany(args: {
      where: { userId: string; codeHash: string; usedAt: null };
      data: { usedAt: Date };
    }): Promise<{ count: number }>;
  };
}

export interface AuditCreate {
  actorId: string;
  recordedActorId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, string | null> | null;
}

export interface UserCreate {
  username: string;
  password: string;
  email: string;
  phoneNumber: string;
  role: UserRoleName;
  avatarUrl?: string | null;
  emailVerifiedAt?: Date | null;
  accountStatus: AccountStatusName;
  technicianStatus?: TechnicianStatusName | null;
}

export type UserPatch = Partial<
  Pick<
    AuthUser,
    | 'password'
    | 'phoneNumber'
    | 'avatarUrl'
    | 'emailVerifiedAt'
    | 'accountStatus'
    | 'technicianStatus'
    | 'role'
    | 'mfaEnabled'
    | 'mfaSecret'
  >
>;

export interface RefreshCreate {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface OneTimeCreate {
  userId: string;
  purpose: TokenPurposeName;
  tokenHash: string;
  expiresAt: Date;
}

export function toPublicUser(user: AuthUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    phoneNumber: user.phoneNumber,
    role: user.role,
    avatarUrl: user.avatarUrl,
    accountStatus: user.accountStatus,
    technicianStatus: user.technicianStatus,
    emailVerified: user.emailVerifiedAt !== null,
    mfaEnabled: user.mfaEnabled === true,
    createdAt: user.createdAt.toISOString(),
  };
}
