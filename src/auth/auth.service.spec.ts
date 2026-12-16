import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { totpCode } from './totp';
import { compare } from 'bcrypt';
import { PrismaService } from 'src/prisma/prisma.service';
import { AuthService } from './auth.service';
import type {
  AuditCreate,
  AuthDatabase,
  AuthUser,
  OneTimeRow,
  PublicUser,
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
    const byUsername = sessionOf(
      await service.signin('client_one', 'StrongP@ssw0rd'),
    );
    const byEmail = sessionOf(
      await service.signin('client@example.com', 'StrongP@ssw0rd'),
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
    const first = sessionOf(
      await service.signin('client_one', 'StrongP@ssw0rd'),
    );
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
    const first = sessionOf(
      await service.signin('client_one', 'StrongP@ssw0rd'),
    );
    const second = sessionOf(
      await service.signin('client_one', 'StrongP@ssw0rd'),
    );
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
    const session = sessionOf(
      await service.signin('client_one', 'StrongP@ssw0rd'),
    );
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
    const signedIn = sessionOf(
      await service.signin('client_one', 'NewP@ssw0rd1'),
    );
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

  it('requires administrator MFA when configured and leaves client MFA optional', async () => {
    process.env.ADMIN_MFA_REQUIRED = 'true';
    try {
      const jwt = new JwtService({
        secret: process.env.JWT_SECRET,
        signOptions: { expiresIn: 900 },
      });
      const localMail: OutboundMail[] = [];
      const mfa = new AuthService(db as unknown as PrismaService, jwt, {
        send: (message: OutboundMail) => {
          localMail.push(message);
          return Promise.resolve();
        },
      } as MailService);
      await mfa.provisionAdmin('unit-test-provision-key', {
        username: 'mfa_admin',
        password: 'StrongP@ssw0rd',
        email: 'mfa.admin@example.com',
        phoneNumber: '+12025550130',
      });
      const setup = await mfa.signin('mfa_admin', 'StrongP@ssw0rd');
      expect('mfaSetupRequired' in setup && setup.mfaSetupRequired).toBe(true);
      if (!('secret' in setup)) throw new Error('expected a setup secret');
      const session = await mfa.enableMfa(
        setup.mfaToken,
        totpCode(setup.secret),
      );
      expect(session.user.mfaEnabled).toBe(true);
      const challenge = await mfa.signin('mfa_admin', 'StrongP@ssw0rd');
      expect('mfaRequired' in challenge && challenge.mfaRequired).toBe(true);
      if (!('mfaToken' in challenge) || !('mfaRequired' in challenge)) {
        throw new Error('expected an MFA challenge');
      }
      const verified = await mfa.verifyMfa(
        challenge.mfaToken,
        totpCode(setup.secret),
      );
      expect(verified.accessToken.length).toBeGreaterThan(10);

      await mfa.register(
        registration({
          username: 'mfa_client',
          email: 'mfa.client@example.com',
        }),
      );
      await mfa.verifyEmail(tokenFrom(localMail[0].text));
      const clientSession = await mfa.signin('mfa_client', 'StrongP@ssw0rd');
      expect('accessToken' in clientSession).toBe(true);
      if (!('user' in clientSession)) throw new Error('expected a session');
      const enrollment = await mfa.beginMfaSetup(clientSession.user.id);
      const enrolled = await mfa.enableMfa(
        enrollment.mfaToken,
        totpCode(enrollment.secret),
      );
      expect(enrolled.user.mfaEnabled).toBe(true);
      expect(enrolled.recoveryCodes).toHaveLength(8);
      const recoveryCode = enrolled.recoveryCodes[0];
      await mfa.logoutAll(enrolled.user.id);
      const clientChallenge = await mfa.signin('mfa_client', 'StrongP@ssw0rd');
      if (
        !('mfaToken' in clientChallenge) ||
        !('mfaRequired' in clientChallenge)
      ) {
        throw new Error('expected a client MFA challenge');
      }
      const recovered = await mfa.verifyMfa(
        clientChallenge.mfaToken,
        recoveryCode,
      );
      expect(recovered.user.mfaEnabled).toBe(true);
      const reuse = await mfa.signin('mfa_client', 'StrongP@ssw0rd');
      if (!('mfaToken' in reuse))
        throw new Error('expected a second challenge');
      await expect(
        mfa.verifyMfa(reuse.mfaToken, recoveryCode),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      const rotated = await mfa.regenerateRecoveryCodes(
        enrolled.user.id,
        'StrongP@ssw0rd',
        totpCode(enrollment.secret),
      );
      expect(rotated.recoveryCodes).toHaveLength(8);
      expect(rotated.recoveryCodes).not.toContain(recoveryCode);

      await mfa.forgotPassword('mfa.client@example.com');
      await mfa.resetPassword(
        tokenFrom(localMail[localMail.length - 1].text),
        'NewStrongP@ssw0rd',
      );
      const afterReset = await mfa.signin('mfa_client', 'NewStrongP@ssw0rd');
      expect('mfaRequired' in afterReset && afterReset.mfaRequired).toBe(true);
    } finally {
      delete process.env.ADMIN_MFA_REQUIRED;
    }
  });
});

function sessionOf(result: Awaited<ReturnType<AuthService['signin']>>): {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser;
} {
  if (!('accessToken' in result)) {
    throw new Error('expected a signed-in session');
  }
  return result;
}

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
  const recoveryCodes: Array<{
    userId: string;
    codeHash: string;
    usedAt: Date | null;
  }> = [];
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
    mfaRecoveryCode: {
      deleteMany({ where }) {
        const before = recoveryCodes.length;
        for (let index = recoveryCodes.length - 1; index >= 0; index -= 1) {
          if (recoveryCodes[index].userId === where.userId) {
            recoveryCodes.splice(index, 1);
          }
        }
        return settled({ count: before - recoveryCodes.length });
      },
      createMany({ data }) {
        for (const row of data) {
          recoveryCodes.push({ ...row, usedAt: null });
        }
        return settled({ count: data.length });
      },
      updateMany({ where, data }) {
        const row = recoveryCodes.find(
          (item) =>
            item.userId === where.userId &&
            item.codeHash === where.codeHash &&
            item.usedAt === null,
        );
        if (!row) return settled({ count: 0 });
        row.usedAt = data.usedAt;
        return settled({ count: 1 });
      },
    },
    audits,
  };
}
