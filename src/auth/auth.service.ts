import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { compare, hash } from 'bcrypt';
import { PrismaService } from 'src/prisma/prisma.service';
import { readAuthConfig, type AuthConfig } from './auth.config';
import {
  toPublicUser,
  type AccountStatusName,
  type AuthDatabase,
  type AuthUser,
  type PublicUser,
  type TechnicianStatusName,
  type TokenPurposeName,
  type UserPatch,
  type UserRoleName,
} from './auth.types';
import type { ProvisionAdminDto } from './dto/provision-admin.dto';
import type { RegisterDto } from './dto/register.dto';
import type { UpdateMeDto } from './dto/update-me.dto';
import { MailService } from './mail.service';
import {
  hashOpaqueToken,
  newFamilyId,
  newOpaqueToken,
  secretsMatch,
} from './token.util';
import type { JwtPayload } from './jwt.payload.interface';
import { decryptSecret, encryptSecret, mfaKeyMaterial } from './mfa-crypto';
import { adminMfaRequired } from './mfa-policy';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp';
import { generateRecoveryCodes, hashRecoveryCode } from './recovery-codes';

const PASSWORD_ROUNDS = 12;

@Injectable()
export class AuthService {
  private readonly db: AuthDatabase;
  private readonly config: AuthConfig;

  constructor(
    prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly mail: MailService,
    @Optional() private readonly events?: EventEmitter2,
  ) {
    this.db = prisma as unknown as AuthDatabase;
    this.config = readAuthConfig();
  }

  async register(dto: RegisterDto): Promise<PublicUser> {
    this.assertPublicRole(dto.role);
    const password = await hash(dto.password, PASSWORD_ROUNDS);
    const user = await this.createUser({
      username: dto.username.trim(),
      password,
      email: dto.email.trim().toLowerCase(),
      phoneNumber: dto.phoneNumber,
      role: dto.role,
      avatarUrl: dto.avatarUrl ?? null,
      emailVerifiedAt: null,
      accountStatus: 'ACTIVE',
      technicianStatus: dto.role === 'NAIL_TECH' ? 'PENDING' : null,
    });
    await this.issueOneTimeToken(
      user,
      'EMAIL_VERIFICATION',
      24 * 60 * 60 * 1000,
      'Verify your email',
    );
    return toPublicUser(user);
  }

  async provisionAdmin(
    provisionKey: string,
    dto: ProvisionAdminDto,
  ): Promise<PublicUser> {
    if (!secretsMatch(provisionKey, this.config.adminProvisionKey)) {
      throw new ForbiddenException('Admin provisioning is not authorized');
    }
    const password = await hash(dto.password, PASSWORD_ROUNDS);
    const user = await this.createUser({
      username: dto.username.trim(),
      password,
      email: dto.email.trim().toLowerCase(),
      phoneNumber: dto.phoneNumber,
      role: 'ADMIN',
      avatarUrl: dto.avatarUrl ?? null,
      emailVerifiedAt: new Date(),
      accountStatus: 'ACTIVE',
      technicianStatus: null,
    });
    await this.recordAudit(user.id, 'ADMIN_PROVISIONED', 'User', user.id, {
      source: 'provision-key',
    });
    return toPublicUser(user);
  }

  async verifyEmail(token: string): Promise<PublicUser> {
    const record = await this.consumeOneTimeToken(token, 'EMAIL_VERIFICATION');
    const user = await this.db.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: new Date() },
    });
    return toPublicUser(user);
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.db.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user || user.emailVerifiedAt) {
      return;
    }
    await this.issueOneTimeToken(
      user,
      'EMAIL_VERIFICATION',
      24 * 60 * 60 * 1000,
      'Verify your email',
    );
  }

  async signin(
    login: string,
    password: string,
  ): Promise<
    | {
        accessToken: string;
        refreshToken: string;
        expiresIn: number;
        user: PublicUser;
      }
    | {
        mfaRequired: true;
        mfaToken: string;
      }
    | {
        mfaSetupRequired: true;
        mfaToken: string;
        secret: string;
        otpauthUrl: string;
      }
  > {
    const identifier = login.trim();
    const user = await this.db.user.findFirst({
      where: {
        OR: [{ username: identifier }, { email: identifier.toLowerCase() }],
      },
    });
    const passwordMatches = user
      ? await compare(password, user.password)
      : false;
    if (!user || !passwordMatches) {
      throw new UnauthorizedException('Check username or password');
    }
    this.assertCanAuthenticate(user);
    if (user.mfaEnabled && user.mfaSecret) {
      return {
        mfaRequired: true,
        mfaToken: this.signMfaToken(user, 'mfa'),
      };
    }
    if (user.role === 'ADMIN' && adminMfaRequired()) {
      const secret = generateTotpSecret();
      return {
        mfaSetupRequired: true,
        mfaToken: this.signMfaToken(user, 'mfa-setup', secret),
        secret,
        otpauthUrl: otpauthUrl(user.username, secret),
      };
    }
    return this.issueSession(user);
  }

  async beginMfaSetup(userId: string): Promise<{
    mfaToken: string;
    secret: string;
    otpauthUrl: string;
  }> {
    const user = await this.requireUser(userId);
    if (user.mfaEnabled) {
      throw new BadRequestException('Authenticator is already enabled');
    }
    const secret = generateTotpSecret();
    return {
      mfaToken: this.signMfaToken(user, 'mfa-setup', secret),
      secret,
      otpauthUrl: otpauthUrl(user.username, secret),
    };
  }

  async enableMfa(
    mfaToken: string,
    code: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: PublicUser;
    recoveryCodes: string[];
  }> {
    const payload = this.readMfaToken(mfaToken, 'mfa-setup');
    if (!payload.secret) {
      throw new UnauthorizedException('Invalid authenticator setup');
    }
    const secret = decryptSecret(payload.secret, mfaKeyMaterial());
    if (!verifyTotp(secret, code)) {
      throw new UnauthorizedException('Invalid authenticator code');
    }
    const user = await this.db.user.update({
      where: { id: payload.sub },
      data: { mfaEnabled: true, mfaSecret: payload.secret },
    });
    const recoveryCodes = await this.replaceRecoveryCodes(user.id);
    const session = await this.issueSession(user);
    return { ...session, recoveryCodes };
  }

  async verifyMfa(
    mfaToken: string,
    code: string,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: PublicUser;
  }> {
    const payload = this.readMfaToken(mfaToken, 'mfa');
    const user = await this.requireUser(payload.sub);
    this.assertCanAuthenticate(user);
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new UnauthorizedException('Authenticator is not enabled');
    }
    const secret = decryptSecret(user.mfaSecret, mfaKeyMaterial());
    if (!(await this.acceptMfaFactor(user.id, secret, code))) {
      throw new UnauthorizedException('Invalid authenticator code');
    }
    return this.issueSession(user);
  }

  async disableMfa(
    userId: string,
    password: string,
    code: string,
  ): Promise<PublicUser> {
    const user = await this.requireUser(userId);
    if (user.role === 'ADMIN' && adminMfaRequired()) {
      throw new ForbiddenException('Administrators must keep MFA enabled');
    }
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new BadRequestException('Authenticator is not enabled');
    }
    const passwordMatches = await compare(password, user.password);
    const secret = decryptSecret(user.mfaSecret, mfaKeyMaterial());
    if (
      !passwordMatches ||
      !(await this.acceptMfaFactor(user.id, secret, code))
    ) {
      throw new UnauthorizedException('Invalid password or authenticator code');
    }
    await this.db.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
    const updated = await this.db.user.update({
      where: { id: user.id },
      data: { mfaEnabled: false, mfaSecret: null },
    });
    await this.logoutAll(user.id);
    return toPublicUser(updated);
  }

  async regenerateRecoveryCodes(
    userId: string,
    password: string,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.requireUser(userId);
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new BadRequestException('Authenticator is not enabled');
    }
    const passwordMatches = await compare(password, user.password);
    const secret = decryptSecret(user.mfaSecret, mfaKeyMaterial());
    if (
      !passwordMatches ||
      !(await this.acceptMfaFactor(user.id, secret, code))
    ) {
      throw new UnauthorizedException('Invalid password or authenticator code');
    }
    return { recoveryCodes: await this.replaceRecoveryCodes(user.id) };
  }

  async forgotPassword(email: string): Promise<void> {
    const user = await this.db.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
    if (!user) {
      return;
    }
    await this.issueOneTimeToken(
      user,
      'PASSWORD_RESET',
      60 * 60 * 1000,
      'Reset your password',
    );
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const record = await this.consumeOneTimeToken(token, 'PASSWORD_RESET');
    const passwordHash = await hash(password, PASSWORD_ROUNDS);
    await this.db.user.update({
      where: { id: record.userId },
      data: { password: passwordHash },
    });
    await this.logoutAll(record.userId);
  }

  async refresh(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: PublicUser;
  }> {
    const existing = await this.db.refreshSession.findUnique({
      where: { tokenHash: hashOpaqueToken(refreshToken) },
      include: { user: true },
    });
    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (
      existing.revokedAt ||
      existing.expiresAt.getTime() <= Date.now() ||
      !this.isActiveAccount(existing.user)
    ) {
      await this.revokeFamily(existing.familyId);
      throw new UnauthorizedException('Invalid refresh token');
    }

    const replacement = newOpaqueToken();
    const stored = await this.db.refreshSession.create({
      data: {
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: hashOpaqueToken(replacement),
        expiresAt: this.refreshExpiry(),
      },
    });
    const claimed = await this.db.refreshSession.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date(), replacedById: stored.id },
    });
    if (claimed.count !== 1) {
      await this.db.refreshSession.delete({ where: { id: stored.id } });
      await this.revokeFamily(existing.familyId);
      throw new UnauthorizedException('Invalid refresh token');
    }
    return {
      accessToken: this.signAccessToken(existing.user),
      refreshToken: replacement,
      expiresIn: this.config.accessTtlSeconds,
      user: toPublicUser(existing.user),
    };
  }

  async logout(refreshToken: string): Promise<void> {
    const existing = await this.db.refreshSession.findUnique({
      where: { tokenHash: hashOpaqueToken(refreshToken) },
      include: { user: true },
    });
    if (!existing) {
      return;
    }
    if (existing.revokedAt) {
      await this.revokeFamily(existing.familyId);
      this.events?.emit('auth.logout', { userId: existing.userId });
      return;
    }
    await this.db.refreshSession.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.events?.emit('auth.logout', { userId: existing.userId });
  }

  async logoutAll(userId: string): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.events?.emit('auth.logout', { userId });
  }

  async updateMe(userId: string, dto: UpdateMeDto): Promise<PublicUser> {
    const data: UserPatch = {};
    if (dto.phoneNumber !== undefined) {
      data.phoneNumber = dto.phoneNumber;
    }
    if (dto.avatarUrl !== undefined) {
      data.avatarUrl = dto.avatarUrl;
    }
    if (Object.keys(data).length === 0) {
      const current = await this.requireUser(userId);
      return toPublicUser(current);
    }
    const user = await this.db.user.update({ where: { id: userId }, data });
    return toPublicUser(user);
  }

  async setRole(
    actorId: string,
    userId: string,
    role: UserRoleName,
  ): Promise<PublicUser> {
    if (actorId === userId) {
      throw new ForbiddenException('You cannot change your own role');
    }
    const current = await this.requireUser(userId);
    const data: UserPatch = { role };
    if (role === 'NAIL_TECH') {
      data.technicianStatus = current.technicianStatus ?? 'PENDING';
    } else {
      data.technicianStatus = null;
    }
    const user = await this.db.user.update({ where: { id: userId }, data });
    if (current.role !== role) {
      await this.logoutAll(userId);
    }
    await this.recordAudit(actorId, 'ROLE_CHANGED', 'User', userId, {
      from: current.role,
      to: role,
    });
    return toPublicUser(user);
  }

  async setTechnicianStatus(
    actorId: string,
    userId: string,
    status: TechnicianStatusName,
  ): Promise<PublicUser> {
    if (actorId === userId) {
      throw new ForbiddenException(
        'You cannot change your own technician approval',
      );
    }
    const current = await this.requireUser(userId);
    if (current.role !== 'NAIL_TECH') {
      throw new BadRequestException('User is not a nail technician');
    }
    const user = await this.db.user.update({
      where: { id: userId },
      data: { technicianStatus: status },
    });
    if (status !== 'APPROVED') {
      await this.logoutAll(userId);
    }
    await this.recordAudit(
      actorId,
      technicianAuditAction(status),
      'User',
      userId,
      { from: current.technicianStatus, to: status },
    );
    return toPublicUser(user);
  }

  async setAccountStatus(
    actorId: string,
    userId: string,
    status: AccountStatusName,
  ): Promise<PublicUser> {
    if (actorId === userId) {
      throw new ForbiddenException('You cannot change your own account status');
    }
    await this.requireUser(userId);
    const user = await this.db.user.update({
      where: { id: userId },
      data: { accountStatus: status },
    });
    if (status !== 'ACTIVE') {
      await this.logoutAll(userId);
    }
    await this.recordAudit(
      actorId,
      accountAuditAction(status),
      'User',
      userId,
      {
        to: status,
      },
    );
    return toPublicUser(user);
  }

  private async recordAudit(
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, string | null>,
  ): Promise<void> {
    await this.db.adminAuditLog.create({
      data: {
        actorId,
        recordedActorId: actorId,
        action,
        targetType,
        targetId,
        metadata,
      },
    });
  }

  private assertPublicRole(role: string): void {
    if (role !== 'CLIENT' && role !== 'NAIL_TECH') {
      throw new BadRequestException('role must be CLIENT or NAIL_TECH');
    }
  }

  private assertCanAuthenticate(user: AuthUser): void {
    if (user.accountStatus !== 'ACTIVE') {
      throw new ForbiddenException('Account is not active');
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException('Email is not verified');
    }
  }

  private isActiveAccount(user: AuthUser): boolean {
    return user.accountStatus === 'ACTIVE' && user.emailVerifiedAt !== null;
  }

  private async createUser(
    data: Parameters<AuthDatabase['user']['create']>[0]['data'],
  ): Promise<AuthUser> {
    try {
      return await this.db.user.create({ data });
    } catch (error: unknown) {
      if (isUniqueConflict(error)) {
        throw new ConflictException('Username or email already exists');
      }
      throw error;
    }
  }

  private async requireUser(id: string): Promise<AuthUser> {
    const user = await this.db.user.findUnique({ where: { id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  private async issueSession(user: AuthUser): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: PublicUser;
  }> {
    const refreshToken = newOpaqueToken();
    await this.db.refreshSession.create({
      data: {
        userId: user.id,
        familyId: newFamilyId(),
        tokenHash: hashOpaqueToken(refreshToken),
        expiresAt: this.refreshExpiry(),
      },
    });
    return {
      accessToken: this.signAccessToken(user),
      refreshToken,
      expiresIn: this.config.accessTtlSeconds,
      user: toPublicUser(user),
    };
  }

  private signAccessToken(user: AuthUser): string {
    const payload: JwtPayload = {
      username: user.username,
      sub: user.id,
      role: user.role,
      purpose: 'access',
    };
    return this.jwtService.sign(payload);
  }

  private signMfaToken(
    user: AuthUser,
    purpose: 'mfa' | 'mfa-setup',
    secret?: string,
  ): string {
    const payload: JwtPayload = {
      username: user.username,
      sub: user.id,
      role: user.role,
      purpose,
      secret: secret ? encryptSecret(secret, mfaKeyMaterial()) : undefined,
    };
    return this.jwtService.sign(payload, { expiresIn: 300 });
  }

  private readMfaToken(
    token: string,
    purpose: 'mfa' | 'mfa-setup',
  ): JwtPayload {
    try {
      const payload = this.jwtService.verify<JwtPayload>(token);
      if (payload.purpose !== purpose || !payload.sub) {
        throw new UnauthorizedException('Invalid authenticator token');
      }
      return payload;
    } catch (error: unknown) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Invalid authenticator token');
    }
  }

  private refreshExpiry(): Date {
    return new Date(
      Date.now() + this.config.refreshTtlDays * 24 * 60 * 60 * 1000,
    );
  }

  private async issueOneTimeToken(
    user: AuthUser,
    purpose: TokenPurposeName,
    ttlMs: number,
    subject: string,
  ): Promise<void> {
    await this.db.oneTimeToken.updateMany({
      where: { userId: user.id, purpose, usedAt: null },
      data: { usedAt: new Date() },
    });
    const token = newOpaqueToken();
    await this.db.oneTimeToken.create({
      data: {
        userId: user.id,
        purpose,
        tokenHash: hashOpaqueToken(token),
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    const path =
      purpose === 'EMAIL_VERIFICATION' ? 'verify-email' : 'reset-password';
    await this.mail.send({
      to: user.email,
      subject,
      text: `${subject}: ${this.config.appPublicUrl}/${path}?token=${token}`,
    });
  }

  private async consumeOneTimeToken(
    token: string,
    purpose: TokenPurposeName,
  ): Promise<{ userId: string }> {
    const record = await this.db.oneTimeToken.findUnique({
      where: { tokenHash: hashOpaqueToken(token) },
      include: { user: true },
    });
    if (
      !record ||
      record.purpose !== purpose ||
      record.usedAt ||
      record.expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException('Invalid or expired token');
    }
    const claimed = await this.db.oneTimeToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw new BadRequestException('Invalid or expired token');
    }
    return { userId: record.userId };
  }

  private async acceptMfaFactor(
    userId: string,
    secret: string,
    code: string,
  ): Promise<boolean> {
    if (verifyTotp(secret, code.trim())) return true;
    const consumed = await this.db.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(code), usedAt: null },
      data: { usedAt: new Date() },
    });
    return consumed.count === 1;
  }

  private async replaceRecoveryCodes(userId: string): Promise<string[]> {
    const recoveryCodes = generateRecoveryCodes();
    await this.db.mfaRecoveryCode.deleteMany({ where: { userId } });
    await this.db.mfaRecoveryCode.createMany({
      data: recoveryCodes.map((code) => ({
        userId,
        codeHash: hashRecoveryCode(code),
      })),
    });
    return recoveryCodes;
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

function technicianAuditAction(status: TechnicianStatusName): string {
  if (status === 'APPROVED') return 'TECHNICIAN_APPROVED';
  if (status === 'REJECTED') return 'TECHNICIAN_REJECTED';
  if (status === 'SUSPENDED') return 'TECHNICIAN_SUSPENDED';
  return 'TECHNICIAN_STATUS_CHANGED';
}

function accountAuditAction(status: AccountStatusName): string {
  if (status === 'SUSPENDED') return 'ACCOUNT_SUSPENDED';
  if (status === 'DISABLED') return 'ACCOUNT_DISABLED';
  return 'ACCOUNT_REACTIVATED';
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}
