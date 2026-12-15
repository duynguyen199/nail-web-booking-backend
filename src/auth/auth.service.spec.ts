import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcrypt';
import { PrismaService } from 'src/prisma/prisma.service';
import { AuthService } from './auth.service';
import type {
  AuditCreate,
  AuthDatabase,
  AuthUser,
  OneTimeRow,
  RefreshRow,
} from './auth.types';
import type { RegisterDto } from './dto/register.dto';
import { MailService, type OutboundMail } from './mail.service';

describe('AuthService', () => {
  const sent: OutboundMail[] = [];
  let db: AuthDatabase & { audits: AuditCreate[] };
  let service: AuthService;

  beforeEach(() => {
    process.env.JWT_SECRET = 'unit-test-secret-value';
    process.env.ADMIN_PROVISION_KEY = 'unit-test-provision-key';
    process.env.APP_PUBLIC_URL = 'http://localhost:5173';
    sent.length = 0;
    db = createMemoryAuthDatabase();
    const mail = {
      send: jest.fn((message: OutboundMail) => {
        sent.push(message);
        return Promise.resolve();
      }),
    };
    const jwt = {
      sign: jest.fn((payload: { sub: string }) => `access.${payload.sub}`),
    };
    service = new AuthService(
      db as unknown as PrismaService,
      jwt as unknown as JwtService,
      mail as unknown as MailService,
    );
  });

  function registration(overrides: Partial<RegisterDto> = {}): RegisterDto {
    return {
      username: 'client_one',
      password: 'StrongP@ssw0rd',
      email: 'Client@Example.com',
      phoneNumber: '+12025550123',
      role: 'CLIENT',
      ...overrides,
    };
  }

  it('registers a client and a pending technician, and rejects admin', async () => {
    const client = await service.register(registration());
    expect(client.role).toBe('CLIENT');
    expect(client.email).toBe('client@example.com');
    expect(client.emailVerified).toBe(false);
    expect(client.technicianStatus).toBeNull();
    expect(client).not.toHaveProperty('password');

    const tech = await service.register(
      registration({
        username: 'tech_one',
        email: 'tech@example.com',
        role: 'NAIL_TECH',
        avatarUrl: 'https://example.com/a.jpg',
      }),
    );
    expect(tech.role).toBe('NAIL_TECH');
    expect(tech.technicianStatus).toBe('PENDING');
    expect(tech.avatarUrl).toBe('https://example.com/a.jpg');

    await expect(
      service.register(registration({ role: 'ADMIN' as 'CLIENT' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.register(registration())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('signs in with username or email only after verification', async () => {
    await service.register(registration());
    await expect(
      service.signin('client_one', 'StrongP@ssw0rd'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await service.verifyEmail(tokenFrom(sent[0].text));
    const byUsername = await service.signin('client_one', 'StrongP@ssw0rd');
    const byEmail = await service.signin(
      'client@example.com',
      'StrongP@ssw0rd',
    );
    expect(byUsername.accessToken).toContain('access.');
    expect(byUsername.refreshToken).not.toBe(byEmail.refreshToken);
    expect(byUsername.user.emailVerified).toBe(true);
    await expect(
      service.signin('client_one', 'WrongP@ssw0rd'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rotates refresh tokens and revokes the family when an old token is reused', async () => {
    await service.register(registration());
    await service.verifyEmail(tokenFrom(sent[0].text));
    const first = await service.signin('client_one', 'StrongP@ssw0rd');
    const second = await service.refresh(first.refreshToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    await expect(service.refresh(first.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.refresh(second.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('logs out one session and logs out every session', async () => {
    await service.register(registration());
    await service.verifyEmail(tokenFrom(sent[0].text));
    const first = await service.signin('client_one', 'StrongP@ssw0rd');
    const second = await service.signin('client_one', 'StrongP@ssw0rd');
    await service.logout(first.refreshToken);
    const stillActive = await service.refresh(second.refreshToken);
    await expect(service.refresh(first.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const continued = await service.refresh(stillActive.refreshToken);
    await service.logoutAll(continued.user.id);
    await expect(
      service.refresh(continued.refreshToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('resets a password and revokes existing sessions', async () => {
    await service.register(registration());
    await service.verifyEmail(tokenFrom(sent[0].text));
    const session = await service.signin('client_one', 'StrongP@ssw0rd');
    sent.length = 0;
    await service.forgotPassword('missing@example.com');
    expect(sent).toHaveLength(0);
    await service.forgotPassword('client@example.com');
    await service.resetPassword(tokenFrom(sent[0].text), 'NewP@ssw0rd1');
    await expect(
      service.signin('client_one', 'StrongP@ssw0rd'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.refresh(session.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const signedIn = await service.signin('client_one', 'NewP@ssw0rd1');
    expect(signedIn.user.username).toBe('client_one');
    const stored = await db.user.findUnique({
      where: { username: 'client_one' },
    });
    expect(stored).not.toBeNull();
    expect(await compare('NewP@ssw0rd1', stored?.password ?? '')).toBe(true);
  });

  it('blocks self role changes and provisions admins only with the server key', async () => {
    await expect(
      service.provisionAdmin('wrong-key-value', {
        username: 'admin_one',
        password: 'StrongP@ssw0rd',
        email: 'admin@example.com',
        phoneNumber: '+12025550124',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const admin = await service.provisionAdmin('unit-test-provision-key', {
      username: 'admin_one',
      password: 'StrongP@ssw0rd',
      email: 'admin@example.com',
      phoneNumber: '+12025550124',
    });
    expect(admin.role).toBe('ADMIN');
    expect(admin.emailVerified).toBe(true);
    await expect(
      service.setRole(admin.id, admin.id, 'CLIENT'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const tech = await service.register(
      registration({
        username: 'tech_one',
        email: 'tech@example.com',
        role: 'NAIL_TECH',
      }),
    );
    await expect(
      service.setTechnicianStatus(tech.id, tech.id, 'APPROVED'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const approved = await service.setTechnicianStatus(
      admin.id,
      tech.id,
      'APPROVED',
    );
    expect(approved.technicianStatus).toBe('APPROVED');
    expect(db.audits.map((entry) => entry.action)).toEqual([
      'ADMIN_PROVISIONED',
      'TECHNICIAN_APPROVED',
    ]);
  });
});

function tokenFrom(text: string): string {
  const match = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) {
    throw new Error('email did not include a token');
  }
  return match[1];
}

function settled<T>(value: T): Promise<T> {
  return Promise.resolve(value);
}

function createMemoryAuthDatabase(): AuthDatabase & { audits: AuditCreate[] } {
  const users: AuthUser[] = [];
  const sessions: RefreshRow[] = [];
  const tokens: OneTimeRow[] = [];
  const audits: AuditCreate[] = [];
  let sequence = 0;
  const nextId = () =>
    `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`;

  return {
    user: {
      create({ data }) {
        if (
          users.some(
            (user) =>
              user.username === data.username || user.email === data.email,
          )
        ) {
          const error = new Error('Unique constraint') as Error & {
            code: string;
          };
          error.code = 'P2002';
          throw error;
        }
        const user: AuthUser = {
          id: nextId(),
          username: data.username,
          password: data.password,
          email: data.email,
          phoneNumber: data.phoneNumber,
          role: data.role,
          avatarUrl: data.avatarUrl ?? null,
          emailVerifiedAt: data.emailVerifiedAt ?? null,
          accountStatus: data.accountStatus,
          technicianStatus: data.technicianStatus ?? null,
          createdAt: new Date(),
        };
        users.push(user);
        return settled(user);
      },
      findUnique({ where }) {
        if ('id' in where) {
          return settled(users.find((user) => user.id === where.id) ?? null);
        }
        if ('username' in where) {
          return settled(
            users.find((user) => user.username === where.username) ?? null,
          );
        }
        return settled(
          users.find((user) => user.email === where.email) ?? null,
        );
      },
      findFirst({ where }) {
        return settled(
          users.find((user) =>
            where.OR.some((clause) =>
              'username' in clause
                ? user.username === clause.username
                : user.email === clause.email,
            ),
          ) ?? null,
        );
      },
      update({ where, data }) {
        const user = users.find((item) => item.id === where.id);
        if (!user) {
          throw new Error('User not found');
        }
        Object.assign(user, data);
        return settled(user);
      },
    },
    refreshSession: {
      create({ data }) {
        const row: RefreshRow = {
          id: nextId(),
          userId: data.userId,
          familyId: data.familyId,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
          revokedAt: null,
          replacedById: null,
          createdAt: new Date(),
        };
        sessions.push(row);
        return settled(row);
      },
      findUnique({ where }) {
        const row = sessions.find((item) => item.tokenHash === where.tokenHash);
        if (!row) {
          return settled(null);
        }
        const user = users.find((item) => item.id === row.userId);
        if (!user) {
          return settled(null);
        }
        return settled({ ...row, user });
      },
      updateMany({ where, data }) {
        const matches = sessions.filter(
          (item) =>
            item.revokedAt === null &&
            (where.id === undefined || item.id === where.id) &&
            (where.userId === undefined || item.userId === where.userId) &&
            (where.familyId === undefined || item.familyId === where.familyId),
        );
        for (const item of matches) {
          item.revokedAt = data.revokedAt;
          if (data.replacedById) {
            item.replacedById = data.replacedById;
          }
        }
        return settled({ count: matches.length });
      },
      delete({ where }) {
        const index = sessions.findIndex((item) => item.id === where.id);
        const [removed] = sessions.splice(index, 1);
        return settled(removed);
      },
    },
    oneTimeToken: {
      create({ data }) {
        const row: OneTimeRow = {
          id: nextId(),
          userId: data.userId,
          purpose: data.purpose,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
          usedAt: null,
          createdAt: new Date(),
        };
        tokens.push(row);
        return settled(row);
      },
      findUnique({ where }) {
        const row = tokens.find((item) => item.tokenHash === where.tokenHash);
        if (!row) {
          return settled(null);
        }
        const user = users.find((item) => item.id === row.userId);
        if (!user) {
          return settled(null);
        }
        return settled({ ...row, user });
      },
      updateMany({ where, data }) {
        const matches = tokens.filter(
          (item) =>
            item.usedAt === null &&
            (where.id === undefined || item.id === where.id) &&
            (where.userId === undefined || item.userId === where.userId) &&
            (where.purpose === undefined || item.purpose === where.purpose),
        );
        for (const item of matches) {
          item.usedAt = data.usedAt;
        }
        return settled({ count: matches.length });
      },
    },
    adminAuditLog: {
      create({ data }) {
        audits.push(data);
        return settled(data);
      },
    },
    audits,
  };
}
