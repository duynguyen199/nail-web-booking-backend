import { ConflictException } from '@nestjs/common';
import type {
  AccountStatusName,
  TechnicianStatusName,
} from 'src/auth/auth.types';
import { PrismaService } from 'src/prisma/prisma.service';
import type { AdminStore, PageQuery } from './admin.store';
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

const userSelect = {
  id: true,
  username: true,
  email: true,
  phoneNumber: true,
  role: true,
  avatarUrl: true,
  emailVerifiedAt: true,
  accountStatus: true,
  technicianStatus: true,
  mfaEnabled: true,
  createdAt: true,
} as const;

interface CategoryRecord {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  _count: { services: number };
}

interface ReportRecord {
  id: string;
  designId: string;
  portfolioImageId: string | null;
  designUrl: string;
  designKey: string;
  techId: string;
  reporterId: string;
  reason: string;
  status: ReportStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  portfolioImage: { url: string; key: string; techId: string } | null;
  reporter: { username: string };
}

interface AuditRecord {
  id: string;
  actorId: string | null;
  recordedActorId: string;
  actorUsername: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string | null;
  targetUserId: string | null;
  targetUsername: string | null;
  targetName: string | null;
  metadata: unknown;
  createdAt: Date;
}

interface PersonRecord {
  id: string;
  username: string;
  name: string;
}

interface UserWhere {
  role?: AdminUser['role'];
  accountStatus?: AccountStatusName;
  technicianStatus?: TechnicianStatusName;
  OR?: Array<
    | { username: { contains: string; mode: 'insensitive' } }
    | { email: { contains: string; mode: 'insensitive' } }
    | { phoneNumber: { contains: string } }
  >;
}

interface AdminDatabase {
  user: {
    findMany(args: {
      where: UserWhere;
      select: typeof userSelect;
      orderBy: { createdAt: 'desc' };
      skip: number;
      take: number;
    }): Promise<AdminUser[]>;
    count(args: { where: UserWhere }): Promise<number>;
    findUnique(args: {
      where: { id: string };
      select: typeof userSelect;
    }): Promise<AdminUser | null>;
    update(args: {
      where: { id: string };
      data: {
        technicianStatus?: TechnicianStatusName | null;
        accountStatus?: AccountStatusName;
      };
      select: typeof userSelect;
    }): Promise<AdminUser>;
  };
  refreshSession: {
    updateMany(args: {
      where: { userId: string; revokedAt: null };
      data: { revokedAt: Date };
    }): Promise<unknown>;
  };
  serviceCategory: {
    create(args: {
      data: { name: string; description: string | null };
      include: { _count: { select: { services: true } } };
    }): Promise<CategoryRecord>;
    update(args: {
      where: { id: string };
      data: {
        name?: string;
        description?: string | null;
        isActive?: boolean;
      };
      include: { _count: { select: { services: true } } };
    }): Promise<CategoryRecord>;
    findUnique(args: {
      where: { id: string };
      include: { _count: { select: { services: true } } };
    }): Promise<CategoryRecord | null>;
    findFirst(args: {
      where: { name: { equals: string; mode: 'insensitive' } };
      include: { _count: { select: { services: true } } };
    }): Promise<CategoryRecord | null>;
    findMany(args: {
      where: { name?: { contains: string; mode: 'insensitive' } };
      include: { _count: { select: { services: true } } };
      orderBy: { name: 'asc' };
      skip: number;
      take: number;
    }): Promise<CategoryRecord[]>;
    count(args: {
      where: { name?: { contains: string; mode: 'insensitive' } };
    }): Promise<number>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  service: {
    count(args: { where: { categoryId: string } }): Promise<number>;
    findUnique(args: {
      where: { id: string };
      select: { id: true; categoryId: true };
    }): Promise<{ id: string; categoryId: string | null } | null>;
    update(args: {
      where: { id: string };
      data: { categoryId: string | null };
    }): Promise<unknown>;
  };
  portfolioImage: {
    findUnique(args: {
      where: { id: string };
      select: {
        id: true;
        techId: true;
        key: true;
        url: true;
        photos: {
          select: { bucket: true; objectKey: true; thumbnailKey: true };
        };
      };
    }): Promise<{
      id: string;
      techId: string;
      key: string;
      url: string;
      photos: DesignFiles['photos'];
    } | null>;
    delete(args: { where: { id: string } }): Promise<unknown>;
  };
  designReport: {
    create(args: {
      data: {
        portfolioImageId: string;
        designId: string;
        designUrl: string;
        designKey: string;
        techId: string;
        reporterId: string;
        reason: string;
      };
      include: {
        portfolioImage: { select: { url: true; key: true; techId: true } };
        reporter: { select: { username: true } };
      };
    }): Promise<ReportRecord>;
    findUnique(args: {
      where: { id: string };
      include: {
        portfolioImage: { select: { url: true; key: true; techId: true } };
        reporter: { select: { username: true } };
      };
    }): Promise<ReportRecord | null>;
    findMany(args: {
      where: { status?: ReportStatus };
      include: {
        portfolioImage: { select: { url: true; key: true; techId: true } };
        reporter: { select: { username: true } };
      };
      orderBy: { createdAt: 'desc' };
      skip: number;
      take: number;
    }): Promise<ReportRecord[]>;
    count(args: { where: { status?: ReportStatus } }): Promise<number>;
    update(args: {
      where: { id: string };
      data: {
        status: Exclude<ReportStatus, 'OPEN'>;
        resolvedAt: Date;
        resolvedById: string;
      };
      include: {
        portfolioImage: { select: { url: true; key: true; techId: true } };
        reporter: { select: { username: true } };
      };
    }): Promise<ReportRecord>;
    updateMany(args: {
      where: { portfolioImageId: string; status: 'OPEN' };
      data: {
        status: 'REMOVED';
        resolvedAt: Date;
        resolvedById: string;
      };
    }): Promise<unknown>;
  };
  adminAuditLog: {
    create(args: {
      data: {
        actorId: string;
        recordedActorId: string;
        actorUsername: string;
        actorName: string;
        action: string;
        targetType: string;
        targetId: string | null;
        targetUserId: string | null;
        targetUsername: string | null;
        targetName: string | null;
        metadata: Record<string, string | null> | null;
      };
    }): Promise<AuditRecord>;
    findMany(args: {
      where: { action?: string };
      orderBy: { createdAt: 'desc' };
      skip: number;
      take: number;
    }): Promise<AuditRecord[]>;
    count(args: { where: { action?: string } }): Promise<number>;
  };
}

export class PrismaAdminStore implements AdminStore {
  private readonly db: AdminDatabase;
  private readonly prisma: PrismaService;

  constructor(prisma: PrismaService) {
    this.prisma = prisma;
    this.db = prisma as unknown as AdminDatabase;
  }

  async searchUsers(
    filter: UserSearch,
    page: PageQuery,
  ): Promise<{ rows: AdminUser[]; total: number }> {
    const where = userWhere(filter);
    const [rows, total] = await Promise.all([
      this.db.user.findMany({
        where,
        select: userSelect,
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      this.db.user.count({ where }),
    ]);
    return { rows, total };
  }

  findUser(id: string): Promise<AdminUser | null> {
    return this.db.user.findUnique({ where: { id }, select: userSelect });
  }

  updateUser(
    id: string,
    patch: {
      technicianStatus?: TechnicianStatusName | null;
      accountStatus?: AccountStatusName;
    },
  ): Promise<AdminUser> {
    return this.db.user.update({
      where: { id },
      data: patch,
      select: userSelect,
    });
  }

  async revokeSessions(userId: string): Promise<void> {
    await this.db.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async createCategory(input: {
    name: string;
    description: string | null;
  }): Promise<CategoryRow> {
    try {
      const created = await this.db.serviceCategory.create({
        data: input,
        include: categoryCount,
      });
      return toCategory(created);
    } catch (error: unknown) {
      if (isUnique(error)) {
        throw new ConflictException('A category with that name already exists');
      }
      throw error;
    }
  }

  async updateCategory(id: string, patch: CategoryPatch): Promise<CategoryRow> {
    const updated = await this.db.serviceCategory.update({
      where: { id },
      data: patch,
      include: categoryCount,
    });
    return toCategory(updated);
  }

  async findCategory(id: string): Promise<CategoryRow | null> {
    const row = await this.db.serviceCategory.findUnique({
      where: { id },
      include: categoryCount,
    });
    return row ? toCategory(row) : null;
  }

  async findCategoryByName(name: string): Promise<CategoryRow | null> {
    const row = await this.db.serviceCategory.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      include: categoryCount,
    });
    return row ? toCategory(row) : null;
  }

  async listCategories(
    filter: CategorySearch,
    page: PageQuery,
  ): Promise<{ rows: CategoryRow[]; total: number }> {
    const where = categoryWhere(filter.q);
    const [rows, total] = await Promise.all([
      this.db.serviceCategory.findMany({
        where,
        include: categoryCount,
        orderBy: { name: 'asc' },
        skip: page.skip,
        take: page.take,
      }),
      this.db.serviceCategory.count({ where }),
    ]);
    return { rows: rows.map(toCategory), total };
  }

  countServices(categoryId: string): Promise<number> {
    return this.db.service.count({ where: { categoryId } });
  }

  async deleteCategory(id: string): Promise<void> {
    await this.db.serviceCategory.delete({ where: { id } });
  }

  findService(
    id: string,
  ): Promise<{ id: string; categoryId: string | null } | null> {
    return this.db.service.findUnique({
      where: { id },
      select: { id: true, categoryId: true },
    });
  }

  async setServiceCategory(
    serviceId: string,
    categoryId: string | null,
  ): Promise<void> {
    await this.db.service.update({
      where: { id: serviceId },
      data: { categoryId },
    });
  }

  async findDesign(id: string): Promise<StoredDesign | null> {
    const row = await this.db.portfolioImage.findUnique({
      where: { id },
      select: designSelect,
    });
    if (!row) return null;
    return {
      id: row.id,
      techId: row.techId,
      key: row.key,
      url: row.url,
      files: { key: row.key, photos: row.photos },
    };
  }

  async createReport(input: {
    portfolioImageId: string;
    reporterId: string;
    reason: string;
    designUrl: string;
    designKey: string;
    techId: string;
  }): Promise<ReportRow> {
    try {
      const created = await this.db.designReport.create({
        data: {
          portfolioImageId: input.portfolioImageId,
          designId: input.portfolioImageId,
          designUrl: input.designUrl,
          designKey: input.designKey,
          techId: input.techId,
          reporterId: input.reporterId,
          reason: input.reason,
        },
        include: reportInclude,
      });
      return toReport(created);
    } catch (error: unknown) {
      if (isUnique(error)) {
        throw new ConflictException('You already reported this design');
      }
      throw error;
    }
  }

  async findReport(id: string): Promise<ReportRow | null> {
    const row = await this.db.designReport.findUnique({
      where: { id },
      include: reportInclude,
    });
    return row ? toReport(row) : null;
  }

  async listReports(
    filter: ReportSearch,
    page: PageQuery,
  ): Promise<{ rows: ReportRow[]; total: number }> {
    const where = filter.status ? { status: filter.status } : {};
    const [rows, total] = await Promise.all([
      this.db.designReport.findMany({
        where,
        include: reportInclude,
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      this.db.designReport.count({ where }),
    ]);
    return { rows: rows.map(toReport), total };
  }

  async resolveReport(
    id: string,
    status: Exclude<ReportStatus, 'OPEN'>,
    resolverId: string,
  ): Promise<ReportRow> {
    const updated = await this.db.designReport.update({
      where: { id },
      data: { status, resolvedAt: new Date(), resolvedById: resolverId },
      include: reportInclude,
    });
    return toReport(updated);
  }

  async resolveOpenReports(
    designId: string,
    resolverId: string,
  ): Promise<void> {
    await this.db.designReport.updateMany({
      where: { portfolioImageId: designId, status: 'OPEN' },
      data: {
        status: 'REMOVED',
        resolvedAt: new Date(),
        resolvedById: resolverId,
      },
    });
  }

  async deleteDesign(id: string): Promise<DesignFiles> {
    const row = await this.db.portfolioImage.findUnique({
      where: { id },
      select: designSelect,
    });
    if (!row) return { key: '', photos: [] };
    await this.db.portfolioImage.delete({ where: { id } });
    return { key: row.key, photos: row.photos };
  }

  async writeAudit(entry: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string | null;
    metadata: Record<string, string | null> | null;
  }): Promise<AuditRow> {
    const actor = await this.person(entry.actorId);
    const target = await this.targetPerson(entry);
    const created = await this.db.adminAuditLog.create({
      data: {
        ...entry,
        recordedActorId: entry.actorId,
        actorUsername: actor?.username ?? '',
        actorName: actor?.name ?? '',
        targetUserId: target?.id ?? null,
        targetUsername: target?.username ?? null,
        targetName: target?.name ?? null,
      },
    });
    return toAudit(created, new Map());
  }

  async listAudit(
    filter: { action?: string },
    page: PageQuery,
  ): Promise<{ rows: AuditRow[]; total: number }> {
    const where = filter.action ? { action: filter.action } : {};
    const [rows, total] = await Promise.all([
      this.db.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      this.db.adminAuditLog.count({ where }),
    ]);
    const people = await this.people(rows);
    return { rows: rows.map((row) => toAudit(row, people)), total };
  }

  private async person(id: string): Promise<PersonRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        username: true,
        clientProfile: { select: { fullName: true } },
        nailTechProfile: { select: { businessName: true } },
      },
    });
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      name: personName(user),
    };
  }

  private async targetPerson(entry: {
    targetType: string;
    targetId: string | null;
    metadata: Record<string, string | null> | null;
  }): Promise<PersonRecord | null> {
    if (entry.targetType === 'User' && entry.targetId) {
      return this.person(entry.targetId);
    }
    const techId = entry.metadata?.techId;
    if (techId) return this.person(techId);
    if (entry.targetType === 'PortfolioImage' && entry.targetId) {
      const design = await this.prisma.portfolioImage.findUnique({
        where: { id: entry.targetId },
        select: { techId: true },
      });
      if (design) return this.person(design.techId);
    }
    return null;
  }

  private async people(
    rows: AuditRecord[],
  ): Promise<Map<string, PersonRecord>> {
    const ids = new Set<string>();
    for (const row of rows) {
      if (row.actorId) ids.add(row.actorId);
      if (row.targetUserId) ids.add(row.targetUserId);
      if (row.targetType === 'User' && row.targetId) ids.add(row.targetId);
      const techId = metadataOf(row.metadata)?.techId;
      if (techId) ids.add(techId);
    }
    const map = new Map<string, PersonRecord>();
    const wanted = [...ids].filter((id) => id !== '');
    if (wanted.length === 0) return map;
    const users = await this.prisma.user.findMany({
      where: { id: { in: wanted } },
      select: {
        id: true,
        username: true,
        clientProfile: { select: { fullName: true } },
        nailTechProfile: { select: { businessName: true } },
      },
    });
    for (const user of users) {
      map.set(user.id, {
        id: user.id,
        username: user.username,
        name: personName(user),
      });
    }
    return map;
  }
}

const categoryCount = { _count: { select: { services: true } } } as const;

const reportInclude = {
  portfolioImage: { select: { url: true, key: true, techId: true } },
  reporter: { select: { username: true } },
} as const;

const designSelect = {
  id: true,
  techId: true,
  key: true,
  url: true,
  photos: {
    select: { bucket: true, objectKey: true, thumbnailKey: true },
  },
} as const;

function userWhere(filter: UserSearch): UserWhere {
  const where: UserWhere = {};
  if (filter.role) where.role = filter.role;
  if (filter.accountStatus) where.accountStatus = filter.accountStatus;
  if (filter.technicianStatus) where.technicianStatus = filter.technicianStatus;
  const q = filter.q?.trim();
  if (q) {
    where.OR = [
      { username: { contains: q, mode: 'insensitive' } },
      { email: { contains: q, mode: 'insensitive' } },
      { phoneNumber: { contains: q } },
    ];
  }
  return where;
}

function categoryWhere(q: string | undefined): {
  name?: { contains: string; mode: 'insensitive' };
} {
  const term = q?.trim();
  if (!term) return {};
  return { name: { contains: term, mode: 'insensitive' } };
}

function toCategory(row: CategoryRecord): CategoryRow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    isActive: row.isActive,
    serviceCount: row._count.services,
    createdAt: row.createdAt.toISOString(),
  };
}

function toReport(row: ReportRecord): ReportRow {
  const image = row.portfolioImage;
  return {
    id: row.id,
    portfolioImageId: row.designId,
    designUrl: image?.url || row.designUrl,
    designKey: image?.key || row.designKey,
    techId: image?.techId || row.techId,
    designAvailable: image !== null,
    reporterId: row.reporterId,
    reporterUsername: row.reporter.username,
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

function toAudit(
  row: AuditRecord,
  people: Map<string, PersonRecord>,
): AuditRow {
  const actor = row.actorId ? people.get(row.actorId) : undefined;
  const metadata = metadataOf(row.metadata);
  const targetUserId =
    row.targetUserId ??
    (row.targetType === 'User' ? row.targetId : null) ??
    metadata?.techId ??
    null;
  const target = targetUserId ? people.get(targetUserId) : undefined;
  return {
    id: row.id,
    actorId: row.recordedActorId || row.actorId || '',
    actorUsername: actor?.username || row.actorUsername,
    actorName: actor?.name || row.actorName,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    targetUserId,
    targetUsername: target?.username || row.targetUsername,
    targetName: target?.name || row.targetName,
    metadata,
    createdAt: row.createdAt.toISOString(),
  };
}

function personName(user: {
  username: string;
  clientProfile: { fullName: string | null } | null;
  nailTechProfile: { businessName: string | null } | null;
}): string {
  const fullName = user.clientProfile?.fullName?.trim();
  if (fullName) return fullName;
  const businessName = user.nailTechProfile?.businessName?.trim();
  if (businessName) return businessName;
  return user.username;
}

function metadataOf(value: unknown): Record<string, string | null> | null {
  if (!isStringMap(value)) return null;
  return value;
}

function isStringMap(value: unknown): value is Record<string, string | null> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) return false;
    const entry: unknown = descriptor.value;
    if (typeof entry !== 'string' && entry !== null) return false;
  }
  return true;
}

function isUnique(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}
