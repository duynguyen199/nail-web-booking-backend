export interface JwtPayload {
  username: string;
  sub: string;
  role: UserRoleName;
}

type UserRoleName = 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
