import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PublicUser } from 'src/auth/auth.types';
import { readAdminConfig } from './admin.config';
import type { AdminStore, PageQuery } from './admin.store';
import type {
  AdminUser,
  AuditSearch,
  CategoryInput,
  CategoryPatch,
  CategoryRow,
  CategorySearch,
  Page,
  AuditRow,
  ReportRow,
  ReportSearch,
  UserSearch,
} from './admin.types';
import type { DesignObjectCleaner } from './object-cleaner';

@Injectable()
export class AdminService {
  constructor(
    private readonly store: AdminStore,
    private readonly objects: DesignObjectCleaner,
  ) {}

  async searchUsers(filter: UserSearch): Promise<Page<PublicUser>> {
    const window = this.window(filter.page, filter.limit);
    const result = await this.store.searchUsers(filter, window);
    return this.page(result.rows.map(toPublic), result.total, window);
  }

  async approveTechnician(
    actorId: string,
    userId: string,
    note?: string,
  ): Promise<PublicUser> {
    await this.requireTechnicianTarget(actorId, userId);
    const updated = await this.store.updateUser(userId, {
      technicianStatus: 'APPROVED',
    });
    await this.audit(actorId, 'TECHNICIAN_APPROVED', 'User', userId, note);
    return toPublic(updated);
  }

  async rejectTechnician(
    actorId: string,
    userId: string,
    note?: string,
  ): Promise<PublicUser> {
    await this.requireTechnicianTarget(actorId, userId);
    const updated = await this.store.updateUser(userId, {
      technicianStatus: 'REJECTED',
    });
    await this.store.revokeSessions(userId);
    await this.audit(actorId, 'TECHNICIAN_REJECTED', 'User', userId, note);
    return toPublic(updated);
  }

  async suspendAccount(
    actorId: string,
    userId: string,
    note?: string,
  ): Promise<PublicUser> {
    const user = await this.requireOther(
      actorId,
      userId,
      'You cannot change your own account status',
    );
    if (user.accountStatus === 'SUSPENDED') return toPublic(user);
    const updated = await this.store.updateUser(userId, {
      accountStatus: 'SUSPENDED',
    });
    await this.store.revokeSessions(userId);
    await this.audit(actorId, 'ACCOUNT_SUSPENDED', 'User', userId, note);
    return toPublic(updated);
  }

  async reactivateAccount(
    actorId: string,
    userId: string,
    note?: string,
  ): Promise<PublicUser> {
    const user = await this.requireOther(
      actorId,
      userId,
      'You cannot change your own account status',
    );
    if (user.accountStatus === 'ACTIVE') return toPublic(user);
    const updated = await this.store.updateUser(userId, {
      accountStatus: 'ACTIVE',
    });
    await this.audit(actorId, 'ACCOUNT_REACTIVATED', 'User', userId, note);
    return toPublic(updated);
  }

  async createCategory(
    actorId: string,
    input: CategoryInput,
  ): Promise<CategoryRow> {
    const name = cleanName(input.name);
    const existing = await this.store.findCategoryByName(name);
    if (existing) {
      throw new ConflictException('A category with that name already exists');
    }
    const created = await this.store.createCategory({
      name,
      description: cleanDescription(input.description),
    });
    await this.audit(
      actorId,
      'CATEGORY_CREATED',
      'ServiceCategory',
      created.id,
    );
    return created;
  }

  async updateCategory(
    actorId: string,
    id: string,
    patch: CategoryPatch,
  ): Promise<CategoryRow> {
    const current = await this.requireCategory(id);
    const next: CategoryPatch = {};
    if (patch.name !== undefined) {
      const name = cleanName(patch.name);
      const existing = await this.store.findCategoryByName(name);
      if (existing && existing.id !== current.id) {
        throw new ConflictException('A category with that name already exists');
      }
      next.name = name;
    }
    if (patch.description !== undefined) {
      next.description =
        patch.description === null ? null : cleanDescription(patch.description);
    }
    if (patch.isActive !== undefined) next.isActive = patch.isActive;
    const updated = await this.store.updateCategory(id, next);
    await this.audit(actorId, 'CATEGORY_UPDATED', 'ServiceCategory', id);
    return updated;
  }

  async listCategories(filter: CategorySearch): Promise<Page<CategoryRow>> {
    const window = this.window(filter.page, filter.limit);
    const result = await this.store.listCategories(filter, window);
    return this.page(result.rows, result.total, window);
  }

  async deleteCategory(actorId: string, id: string): Promise<{ id: string }> {
    await this.requireCategory(id);
    const used = await this.store.countServices(id);
    if (used > 0) {
      throw new ConflictException(
        'Deactivate this category instead of deleting it',
      );
    }
    await this.store.deleteCategory(id);
    await this.audit(actorId, 'CATEGORY_DELETED', 'ServiceCategory', id);
    return { id };
  }

  async assignServiceCategory(
    actorId: string,
    serviceId: string,
    categoryId: string | null,
  ): Promise<{ serviceId: string; categoryId: string | null }> {
    const service = await this.store.findService(serviceId);
    if (!service) throw new NotFoundException('Service not found');
    if (categoryId) {
      const category = await this.requireCategory(categoryId);
      if (!category.isActive) {
        throw new BadRequestException('Category is not active');
      }
    }
    await this.store.setServiceCategory(serviceId, categoryId);
    await this.store.writeAudit({
      actorId,
      action: 'SERVICE_CATEGORY_ASSIGNED',
      targetType: 'Service',
      targetId: serviceId,
      metadata: { categoryId },
    });
    return { serviceId, categoryId };
  }

  async reportDesign(
    reporterId: string,
    designId: string,
    reason: string,
  ): Promise<ReportRow> {
    const design = await this.store.findDesign(designId);
    if (!design) throw new NotFoundException('Portfolio design not found');
    await this.requireUser(reporterId);
    if (design.techId === reporterId) {
      throw new ForbiddenException('You cannot report your own design');
    }
    const report = await this.store.createReport({
      portfolioImageId: designId,
      reporterId,
      reason: reason.trim(),
      designUrl: design.url,
      designKey: design.key,
      techId: design.techId,
    });
    await this.audit(
      reporterId,
      'DESIGN_REPORTED',
      'PortfolioImage',
      designId,
      undefined,
      { reportId: report.id },
    );
    return report;
  }

  async listReports(filter: ReportSearch): Promise<Page<ReportRow>> {
    const window = this.window(filter.page, filter.limit);
    const result = await this.store.listReports(filter, window);
    return this.page(result.rows, result.total, window);
  }

  async dismissReport(actorId: string, reportId: string): Promise<ReportRow> {
    await this.requireOpenReport(reportId);
    const resolved = await this.store.resolveReport(
      reportId,
      'DISMISSED',
      actorId,
    );
    await this.audit(
      actorId,
      'DESIGN_REPORT_DISMISSED',
      'DesignReport',
      reportId,
    );
    return resolved;
  }

  async removeReportedDesign(
    actorId: string,
    reportId: string,
  ): Promise<{ reportId: string; designId: string }> {
    const report = await this.requireOpenReport(reportId);
    const design = await this.store.findDesign(report.portfolioImageId);
    await this.store.resolveOpenReports(report.portfolioImageId, actorId);
    await this.store.writeAudit({
      actorId,
      action: 'DESIGN_REMOVED',
      targetType: 'PortfolioImage',
      targetId: report.portfolioImageId,
      metadata: { reportId, techId: design?.techId ?? report.techId },
    });
    if (design) {
      const files = await this.store.deleteDesign(design.id);
      await this.objects.deleteDesignFiles(files);
    }
    return { reportId, designId: report.portfolioImageId };
  }

  async listAudit(filter: AuditSearch): Promise<Page<AuditRow>> {
    const window = this.window(filter.page, filter.limit);
    const result = await this.store.listAudit(
      { action: filter.action },
      window,
    );
    return this.page(result.rows, result.total, window);
  }

  private async requireTechnicianTarget(
    actorId: string,
    userId: string,
  ): Promise<void> {
    const user = await this.requireOther(
      actorId,
      userId,
      'You cannot change your own technician approval',
    );
    if (user.role !== 'NAIL_TECH') {
      throw new BadRequestException('User is not a nail technician');
    }
  }

  private async requireOther(
    actorId: string,
    userId: string,
    message: string,
  ): Promise<AdminUser> {
    if (actorId === userId) throw new ForbiddenException(message);
    return this.requireUser(userId);
  }

  private async requireUser(id: string): Promise<AdminUser> {
    const user = await this.store.findUser(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private async requireCategory(id: string): Promise<CategoryRow> {
    const category = await this.store.findCategory(id);
    if (!category) throw new NotFoundException('Category not found');
    return category;
  }

  private async requireOpenReport(id: string): Promise<ReportRow> {
    const report = await this.store.findReport(id);
    if (!report) throw new NotFoundException('Report not found');
    if (report.status !== 'OPEN') {
      throw new ConflictException('This report is already resolved');
    }
    return report;
  }

  private async audit(
    actorId: string,
    action: string,
    targetType: string,
    targetId: string,
    note?: string,
    extra?: Record<string, string | null>,
  ): Promise<void> {
    const metadata: Record<string, string | null> = { ...(extra ?? {}) };
    if (note && note.trim() !== '') metadata.note = note.trim();
    await this.store.writeAudit({
      actorId,
      action,
      targetType,
      targetId,
      metadata: Object.keys(metadata).length === 0 ? null : metadata,
    });
  }

  private window(
    page?: number,
    limit?: number,
  ): PageQuery & {
    page: number;
    limit: number;
  } {
    const config = readAdminConfig();
    const safePage = page ?? 1;
    const safeLimit = Math.min(limit ?? config.defaultLimit, config.maxLimit);
    return {
      page: safePage,
      limit: safeLimit,
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    };
  }

  private page<T>(
    data: T[],
    total: number,
    window: { page: number; limit: number },
  ): Page<T> {
    return {
      data,
      page: window.page,
      limit: window.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / window.limit),
    };
  }
}

function toPublic(user: AdminUser): PublicUser {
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
    mfaEnabled: user.mfaEnabled,
    createdAt: user.createdAt.toISOString(),
  };
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 2) {
    throw new BadRequestException('Category name is too short');
  }
  return trimmed;
}

function cleanDescription(description: string | undefined): string | null {
  if (description === undefined) return null;
  const trimmed = description.trim();
  return trimmed === '' ? null : trimmed;
}
