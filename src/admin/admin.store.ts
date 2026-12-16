import type {
  AccountStatusName,
  TechnicianStatusName,
} from 'src/auth/auth.types';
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

export interface PageQuery {
  skip: number;
  take: number;
}

export interface AdminStore {
  searchUsers(
    filter: UserSearch,
    page: PageQuery,
  ): Promise<{ rows: AdminUser[]; total: number }>;
  findUser(id: string): Promise<AdminUser | null>;
  updateUser(
    id: string,
    patch: {
      technicianStatus?: TechnicianStatusName | null;
      accountStatus?: AccountStatusName;
    },
  ): Promise<AdminUser>;
  revokeSessions(userId: string): Promise<void>;
  createCategory(input: {
    name: string;
    description: string | null;
  }): Promise<CategoryRow>;
  updateCategory(id: string, patch: CategoryPatch): Promise<CategoryRow>;
  findCategory(id: string): Promise<CategoryRow | null>;
  findCategoryByName(name: string): Promise<CategoryRow | null>;
  listCategories(
    filter: CategorySearch,
    page: PageQuery,
  ): Promise<{ rows: CategoryRow[]; total: number }>;
  countServices(categoryId: string): Promise<number>;
  deleteCategory(id: string): Promise<void>;
  findService(
    id: string,
  ): Promise<{ id: string; categoryId: string | null } | null>;
  setServiceCategory(
    serviceId: string,
    categoryId: string | null,
  ): Promise<void>;
  findDesign(id: string): Promise<StoredDesign | null>;
  createReport(input: {
    portfolioImageId: string;
    reporterId: string;
    reason: string;
    designUrl: string;
    designKey: string;
    techId: string;
  }): Promise<ReportRow>;
  findReport(id: string): Promise<ReportRow | null>;
  listReports(
    filter: ReportSearch,
    page: PageQuery,
  ): Promise<{ rows: ReportRow[]; total: number }>;
  resolveReport(
    id: string,
    status: Exclude<ReportStatus, 'OPEN'>,
    resolverId: string,
  ): Promise<ReportRow>;
  resolveOpenReports(designId: string, resolverId: string): Promise<void>;
  deleteDesign(id: string): Promise<DesignFiles>;
  writeAudit(entry: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string | null;
    metadata: Record<string, string | null> | null;
  }): Promise<AuditRow>;
  listAudit(
    filter: { action?: string },
    page: PageQuery,
  ): Promise<{ rows: AuditRow[]; total: number }>;
}
