import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { AdminStore, PageQuery } from './admin.store';
import { AdminService } from './admin.service';
import type {
  AdminUser,
  AuditRow,
  CategoryPatch,
  CategoryRow,
  CategorySearch,
  DesignFiles,
  ReportRow,
  ReportSearch,
  ReportStatus,
  StoredDesign,
  UserSearch,
} from './admin.types';
import type { DesignObjectCleaner } from './object-cleaner';

describe('AdminService', () => {
  let store: MemoryStore;
  let cleaner: FakeCleaner;
  let service: AdminService;

  beforeEach(() => {
    store = new MemoryStore();
    cleaner = new FakeCleaner();
    service = new AdminService(store, cleaner);
    store.users.push(
      user('admin', 'ADMIN'),
      user('client', 'CLIENT'),
      user('tech', 'NAIL_TECH', 'PENDING'),
    );
  });

  it('searches users by text and role without exposing a password', async () => {
    const page = await service.searchUsers({ q: 'TECH', role: 'NAIL_TECH' });
    expect(page.total).toBe(1);
    expect(page.data[0]?.username).toBe('tech');
    expect(JSON.stringify(page)).not.toContain('password');
  });

  it('rejects approval of a client and of the acting admin', async () => {
    await expect(
      service.approveTechnician('admin', 'client'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.approveTechnician('admin', 'admin'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('approves and rejects technicians and revokes a rejected technician', async () => {
    const approved = await service.approveTechnician('admin', 'tech', 'Ready');
    expect(approved.technicianStatus).toBe('APPROVED');
    expect(store.revoked).toEqual([]);

    const rejected = await service.rejectTechnician('admin', 'tech');
    expect(rejected.technicianStatus).toBe('REJECTED');
    expect(store.revoked).toEqual(['tech']);
    expect(store.audits.map((entry) => entry.action)).toEqual([
      'TECHNICIAN_APPROVED',
      'TECHNICIAN_REJECTED',
    ]);
  });

  it('suspends and reactivates another account but not the actor', async () => {
    await expect(
      service.suspendAccount('admin', 'admin'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const suspended = await service.suspendAccount('admin', 'client');
    expect(suspended.accountStatus).toBe('SUSPENDED');
    expect(store.revoked).toEqual(['client']);
    const again = await service.suspendAccount('admin', 'client');
    expect(again.accountStatus).toBe('SUSPENDED');
    expect(store.audits).toHaveLength(1);
    const active = await service.reactivateAccount('admin', 'client');
    expect(active.accountStatus).toBe('ACTIVE');
  });

  it('manages categories and blocks deletion while a service uses one', async () => {
    const created = await service.createCategory('admin', {
      name: ' Gel ',
      description: ' Overlay ',
    });
    await expect(
      service.createCategory('admin', { name: 'gel' }),
    ).rejects.toBeInstanceOf(ConflictException);
    store.services.push({ id: 'service-1', categoryId: created.id });
    await expect(
      service.deleteCategory('admin', created.id),
    ).rejects.toBeInstanceOf(ConflictException);
    const assigned = await service.assignServiceCategory(
      'admin',
      'service-1',
      created.id,
    );
    expect(assigned.categoryId).toBe(created.id);
    await service.updateCategory('admin', created.id, { isActive: false });
    await expect(
      service.assignServiceCategory('admin', 'service-1', created.id),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('records reports and removes only the reported design', async () => {
    store.designs.push(design('design-1', 'tech'), design('design-2', 'tech'));
    await expect(
      service.reportDesign('tech', 'design-1', 'This is my own work.'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const report = await service.reportDesign(
      'client',
      'design-1',
      'This photo is not a nail design.',
    );
    await expect(
      service.reportDesign(
        'client',
        'design-1',
        'This photo is not a nail design.',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    const dismissed = await service.dismissReport('admin', report.id);
    expect(dismissed.status).toBe('DISMISSED');
    expect(store.designs.map((item) => item.id)).toContain('design-1');

    const second = await service.reportDesign(
      'client',
      'design-2',
      'This photo is not a nail design.',
    );
    const removed = await service.removeReportedDesign('admin', second.id);
    expect(removed.designId).toBe('design-2');
    expect(store.designs.map((item) => item.id)).toEqual(['design-1']);
    expect(cleaner.deleted).toEqual(['portfolio/design-2.jpg']);
    expect(store.audits.map((entry) => entry.action)).toContain(
      'DESIGN_REMOVED',
    );
    const keptReport = store.reports.find((item) => item.id === second.id);
    expect(keptReport?.status).toBe('REMOVED');
    expect(keptReport?.designAvailable).toBe(false);
    expect(keptReport?.portfolioImageId).toBe('design-2');
    expect(keptReport?.designUrl).toBe('https://example.com/design-2.jpg');
    const listed = await service.listReports({});
    expect(listed.data.map((item) => item.id)).toContain(second.id);
    const audit = store.audits.find(
      (entry) => entry.action === 'DESIGN_REMOVED',
    );
    expect(audit?.actorId).toBe('admin');
    expect(audit?.actorUsername).toBe('admin');
    expect(audit?.targetUserId).toBe('tech');
    expect(audit?.targetUsername).toBe('tech');
  });
});

class FakeCleaner implements DesignObjectCleaner {
  deleted: string[] = [];

  deleteDesignFiles(files: DesignFiles): Promise<void> {
    this.deleted.push(files.key);
    return Promise.resolve();
  }
}

class MemoryStore implements AdminStore {
  users: AdminUser[] = [];
  revoked: string[] = [];
  categories: CategoryRow[] = [];
  services: Array<{ id: string; categoryId: string | null }> = [];
  designs: StoredDesign[] = [];
  reports: ReportRow[] = [];
  audits: AuditRow[] = [];

  searchUsers(
    filter: UserSearch,
    page: PageQuery,
  ): Promise<{ rows: AdminUser[]; total: number }> {
    const q = filter.q?.trim().toLowerCase();
    const matched = this.users.filter((item) => {
      if (filter.role && item.role !== filter.role) return false;
      if (filter.accountStatus && item.accountStatus !== filter.accountStatus) {
        return false;
      }
      if (
        filter.technicianStatus &&
        item.technicianStatus !== filter.technicianStatus
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.username.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.phoneNumber.includes(q)
      );
    });
    return Promise.resolve({
      rows: matched.slice(page.skip, page.skip + page.take),
      total: matched.length,
    });
  }

  findUser(id: string): Promise<AdminUser | null> {
    return Promise.resolve(this.users.find((item) => item.id === id) ?? null);
  }

  updateUser(
    id: string,
    patch: {
      technicianStatus?: AdminUser['technicianStatus'];
      accountStatus?: AdminUser['accountStatus'];
    },
  ): Promise<AdminUser> {
    const current = this.users.find((item) => item.id === id);
    if (!current) throw new Error('missing user');
    if (patch.technicianStatus !== undefined) {
      current.technicianStatus = patch.technicianStatus;
    }
    if (patch.accountStatus !== undefined) {
      current.accountStatus = patch.accountStatus;
    }
    return Promise.resolve(current);
  }

  revokeSessions(userId: string): Promise<void> {
    this.revoked.push(userId);
    return Promise.resolve();
  }

  createCategory(input: {
    name: string;
    description: string | null;
  }): Promise<CategoryRow> {
    const row: CategoryRow = {
      id: `category-${this.categories.length + 1}`,
      name: input.name,
      description: input.description,
      isActive: true,
      serviceCount: 0,
      createdAt: new Date().toISOString(),
    };
    this.categories.push(row);
    return Promise.resolve(row);
  }

  updateCategory(id: string, patch: CategoryPatch): Promise<CategoryRow> {
    const current = this.categories.find((item) => item.id === id);
    if (!current) throw new Error('missing category');
    if (patch.name !== undefined) current.name = patch.name;
    if (patch.description !== undefined)
      current.description = patch.description;
    if (patch.isActive !== undefined) current.isActive = patch.isActive;
    return Promise.resolve(current);
  }

  findCategory(id: string): Promise<CategoryRow | null> {
    return Promise.resolve(
      this.categories.find((item) => item.id === id) ?? null,
    );
  }

  findCategoryByName(name: string): Promise<CategoryRow | null> {
    const match = name.toLowerCase();
    return Promise.resolve(
      this.categories.find((item) => item.name.toLowerCase() === match) ?? null,
    );
  }

  listCategories(
    filter: CategorySearch,
    page: PageQuery,
  ): Promise<{ rows: CategoryRow[]; total: number }> {
    const term = filter.q?.trim().toLowerCase();
    const matched = this.categories.filter(
      (item) => !term || item.name.toLowerCase().includes(term),
    );
    return Promise.resolve({
      rows: matched.slice(page.skip, page.skip + page.take),
      total: matched.length,
    });
  }

  countServices(categoryId: string): Promise<number> {
    return Promise.resolve(
      this.services.filter((item) => item.categoryId === categoryId).length,
    );
  }

  deleteCategory(id: string): Promise<void> {
    this.categories = this.categories.filter((item) => item.id !== id);
    return Promise.resolve();
  }

  findService(
    id: string,
  ): Promise<{ id: string; categoryId: string | null } | null> {
    return Promise.resolve(
      this.services.find((item) => item.id === id) ?? null,
    );
  }

  setServiceCategory(
    serviceId: string,
    categoryId: string | null,
  ): Promise<void> {
    const service = this.services.find((item) => item.id === serviceId);
    if (!service) throw new Error('missing service');
    service.categoryId = categoryId;
    return Promise.resolve();
  }

  findDesign(id: string): Promise<StoredDesign | null> {
    return Promise.resolve(this.designs.find((item) => item.id === id) ?? null);
  }

  createReport(input: {
    portfolioImageId: string;
    reporterId: string;
    reason: string;
    designUrl: string;
    designKey: string;
    techId: string;
  }): Promise<ReportRow> {
    const duplicate = this.reports.find(
      (item) =>
        item.portfolioImageId === input.portfolioImageId &&
        item.reporterId === input.reporterId,
    );
    if (duplicate) {
      throw new ConflictException('You already reported this design');
    }
    const design = this.designs.find(
      (item) => item.id === input.portfolioImageId,
    );
    const row: ReportRow = {
      id: `report-${this.reports.length + 1}`,
      portfolioImageId: input.portfolioImageId,
      designUrl: input.designUrl || design?.url || '',
      designKey: input.designKey || design?.key || '',
      techId: input.techId || design?.techId || '',
      designAvailable: true,
      reporterId: input.reporterId,
      reporterUsername: input.reporterId,
      reason: input.reason,
      status: 'OPEN',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    this.reports.push(row);
    return Promise.resolve(row);
  }

  findReport(id: string): Promise<ReportRow | null> {
    return Promise.resolve(this.reports.find((item) => item.id === id) ?? null);
  }

  listReports(
    filter: ReportSearch,
    page: PageQuery,
  ): Promise<{ rows: ReportRow[]; total: number }> {
    const matched = this.reports.filter(
      (item) => !filter.status || item.status === filter.status,
    );
    return Promise.resolve({
      rows: matched.slice(page.skip, page.skip + page.take),
      total: matched.length,
    });
  }

  resolveReport(
    id: string,
    status: Exclude<ReportStatus, 'OPEN'>,
    resolverId: string,
  ): Promise<ReportRow> {
    const report = this.reports.find((item) => item.id === id);
    if (!report || resolverId.trim() === '') throw new Error('missing report');
    report.status = status;
    report.resolvedAt = new Date().toISOString();
    return Promise.resolve(report);
  }

  resolveOpenReports(designId: string, resolverId: string): Promise<void> {
    if (resolverId.trim() === '') throw new Error('missing resolver');
    for (const report of this.reports) {
      if (report.portfolioImageId === designId && report.status === 'OPEN') {
        report.status = 'REMOVED';
        report.resolvedAt = new Date().toISOString();
      }
    }
    return Promise.resolve();
  }

  deleteDesign(id: string): Promise<DesignFiles> {
    const design = this.designs.find((item) => item.id === id);
    this.designs = this.designs.filter((item) => item.id !== id);
    for (const report of this.reports) {
      if (report.portfolioImageId !== id) continue;
      if (report.status === 'OPEN') {
        report.status = 'REMOVED';
        report.resolvedAt = new Date().toISOString();
      }
      report.designAvailable = false;
    }
    return Promise.resolve(design?.files ?? { key: '', photos: [] });
  }

  writeAudit(entry: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string | null;
    metadata: Record<string, string | null> | null;
  }): Promise<AuditRow> {
    const actor = this.users.find((item) => item.id === entry.actorId);
    const targetUserId =
      entry.targetType === 'User'
        ? entry.targetId
        : (entry.metadata?.techId ??
          this.designs.find((item) => item.id === entry.targetId)?.techId ??
          null);
    const target = targetUserId
      ? this.users.find((item) => item.id === targetUserId)
      : undefined;
    const row: AuditRow = {
      id: `audit-${this.audits.length + 1}`,
      actorId: entry.actorId,
      actorUsername: actor?.username ?? '',
      actorName: actor?.username ?? '',
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      targetUserId,
      targetUsername: target?.username ?? null,
      targetName: target?.username ?? null,
      metadata: entry.metadata,
      createdAt: new Date().toISOString(),
    };
    this.audits.push(row);
    return Promise.resolve(row);
  }

  listAudit(
    filter: { action?: string },
    page: PageQuery,
  ): Promise<{ rows: AuditRow[]; total: number }> {
    const matched = this.audits.filter(
      (item) => !filter.action || item.action === filter.action,
    );
    return Promise.resolve({
      rows: matched.slice(page.skip, page.skip + page.take),
      total: matched.length,
    });
  }
}

function user(
  id: string,
  role: AdminUser['role'],
  technicianStatus: AdminUser['technicianStatus'] = null,
): AdminUser {
  return {
    id,
    username: id,
    email: `${id}@example.com`,
    phoneNumber: '+12025550123',
    role,
    avatarUrl: null,
    emailVerifiedAt: new Date('2024-01-02T03:04:05.000Z'),
    accountStatus: 'ACTIVE',
    technicianStatus,
    mfaEnabled: false,
    createdAt: new Date('2024-01-02T03:04:05.000Z'),
  };
}

function design(id: string, techId: string): StoredDesign {
  return {
    id,
    techId,
    key: `portfolio/${id}.jpg`,
    url: `https://example.com/${id}.jpg`,
    files: { key: `portfolio/${id}.jpg`, photos: [] },
  };
}
