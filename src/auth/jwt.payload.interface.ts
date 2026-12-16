export interface JwtPayload {
  username: string;
  sub: string;
  role: UserRoleName;
  purpose?: 'access' | 'mfa' | 'mfa-setup';
  secret?: string;
}

type UserRoleName = 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
