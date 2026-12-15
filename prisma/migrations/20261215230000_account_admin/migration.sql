-- Administration records. Existing users, services, and portfolio rows are not rewritten.

CREATE TYPE "public"."DesignReportStatus" AS ENUM ('OPEN', 'DISMISSED', 'REMOVED');

CREATE TABLE "public"."ServiceCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCategory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ServiceCategory_name_key" ON "public"."ServiceCategory"("name");

ALTER TABLE "public"."Service" ADD COLUMN "categoryId" TEXT;

CREATE INDEX "Service_categoryId_idx" ON "public"."Service"("categoryId");

ALTER TABLE "public"."Service" ADD CONSTRAINT "Service_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "public"."ServiceCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "public"."DesignReport" (
    "id" TEXT NOT NULL,
    "portfolioImageId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "public"."DesignReportStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,

    CONSTRAINT "DesignReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DesignReport_reporterId_portfolioImageId_key" ON "public"."DesignReport"("reporterId", "portfolioImageId");
CREATE INDEX "DesignReport_status_idx" ON "public"."DesignReport"("status");
CREATE INDEX "DesignReport_portfolioImageId_idx" ON "public"."DesignReport"("portfolioImageId");

ALTER TABLE "public"."DesignReport" ADD CONSTRAINT "DesignReport_portfolioImageId_fkey" FOREIGN KEY ("portfolioImageId") REFERENCES "public"."PortfolioImage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."DesignReport" ADD CONSTRAINT "DesignReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."DesignReport" ADD CONSTRAINT "DesignReport_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "public"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "public"."AdminAuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdminAuditLog_actorId_idx" ON "public"."AdminAuditLog"("actorId");
CREATE INDEX "AdminAuditLog_createdAt_idx" ON "public"."AdminAuditLog"("createdAt");
CREATE INDEX "AdminAuditLog_action_idx" ON "public"."AdminAuditLog"("action");

ALTER TABLE "public"."AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
