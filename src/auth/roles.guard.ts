import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from 'src/prisma/prisma.service';
import type { AuthDatabase, PublicUser } from './auth.types';
import { toPublicUser } from './auth.types';
import type { JwtPayload } from './jwt.payload.interface';
import { ROLES_KEY } from './roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly db: AuthDatabase;

  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    prisma: PrismaService,
  ) {
    this.db = prisma as unknown as AuthDatabase;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredRoles || requiredRoles.length === 0) {
      return false;
    }

    const request = context.switchToHttp().getRequest<{
      headers: { authorization?: string };
      user?: PublicUser;
    }>();
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException(
        'Missing or invalid Authorization header',
      );
    }

    const token = authHeader.slice('Bearer '.length);

    try {
      const payload = this.jwtService.verify<JwtPayload>(token);
      if (payload.purpose && payload.purpose !== 'access') {
        throw new UnauthorizedException('Invalid token');
      }
      const user = await this.db.user.findUnique({
        where: { id: payload.sub },
      });
      if (!user) {
        throw new UnauthorizedException('User not found');
      }
      if (user.accountStatus !== 'ACTIVE') {
        throw new ForbiddenException('Account is not active');
      }
      if (!user.emailVerifiedAt) {
        throw new ForbiddenException('Email is not verified');
      }

      request.user = toPublicUser(user);
      const matches = requiredRoles.some(
        (role) => role.toUpperCase() === user.role,
      );
      if (!matches) {
        throw new ForbiddenException(
          'You do not have permission for this action',
        );
      }
      if (
        user.role === 'NAIL_TECH' &&
        user.technicianStatus !== 'APPROVED' &&
        requiredRoles.some((role) => role.toUpperCase() === 'NAIL_TECH')
      ) {
        throw new ForbiddenException('Technician is not approved');
      }
      return true;
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid token');
    }
  }
}
