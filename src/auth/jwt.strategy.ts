import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from 'src/prisma/prisma.service';
import { readAuthConfig } from './auth.config';
import { toPublicUser, type AuthDatabase, type PublicUser } from './auth.types';
import type { JwtPayload } from './jwt.payload.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly db: AuthDatabase;

  constructor(prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: readAuthConfig().jwtSecret,
    });
    this.db = prisma as unknown as AuthDatabase;
  }

  async validate(payload: JwtPayload): Promise<PublicUser> {
    if (!payload?.sub || (payload.purpose && payload.purpose !== 'access')) {
      throw new UnauthorizedException('Invalid token');
    }
    const user = await this.db.user.findUnique({ where: { id: payload.sub } });
    if (!user) {
      throw new UnauthorizedException('Invalid token or user not found');
    }
    if (user.accountStatus !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active');
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException('Email is not verified');
    }
    return toPublicUser(user);
  }
}
