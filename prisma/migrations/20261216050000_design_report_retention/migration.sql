-- Keep design reports and their audit history when a portfolio image is deleted.
-- The function is created even when this file is applied before DesignReport exists.

CREATE OR REPLACE FUNCTION "resolve_design_reports_before_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF to_regclass('public."DesignReport"') IS NULL THEN
    RETURN OLD;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'DesignReport'
      AND column_name = 'designId'
  ) THEN
    RETURN OLD;
  END IF;
  UPDATE "DesignReport"
  SET
    "status" = CASE
      WHEN "status" = 'OPEN' THEN 'REMOVED'::"DesignReportStatus"
      ELSE "status"
    END,
    "resolvedAt" = CASE
      WHEN "status" = 'OPEN' THEN CURRENT_TIMESTAMP
      ELSE "resolvedAt"
    END,
    "portfolioImageId" = NULL
  WHERE "portfolioImageId" = OLD."id";
  RETURN OLD;
END;
$fn$;

DO $migration$
BEGIN
  IF to_regclass('public."DesignReport"') IS NOT NULL THEN
    ALTER TABLE "DesignReport" ADD COLUMN IF NOT EXISTS "designId" TEXT;
    ALTER TABLE "DesignReport" ADD COLUMN IF NOT EXISTS "designUrl" TEXT NOT NULL DEFAULT '';
    ALTER TABLE "DesignReport" ADD COLUMN IF NOT EXISTS "designKey" TEXT NOT NULL DEFAULT '';
    ALTER TABLE "DesignReport" ADD COLUMN IF NOT EXISTS "techId" TEXT NOT NULL DEFAULT '';

    UPDATE "DesignReport" AS report
    SET
      "designId" = report."portfolioImageId",
      "designUrl" = image.url,
      "designKey" = image.key,
      "techId" = image."techId"
    FROM "PortfolioImage" AS image
    WHERE report."portfolioImageId" = image.id
      AND report."designId" IS NULL;

    UPDATE "DesignReport"
    SET "designId" = "portfolioImageId"
    WHERE "designId" IS NULL
      AND "portfolioImageId" IS NOT NULL;

    IF EXISTS (
      SELECT 1 FROM "DesignReport" WHERE "designId" IS NULL
    ) THEN
      RAISE EXCEPTION 'DesignReport rows are missing a design id';
    END IF;

    ALTER TABLE "DesignReport" ALTER COLUMN "designId" SET NOT NULL;

    ALTER TABLE "DesignReport" DROP CONSTRAINT IF EXISTS "DesignReport_portfolioImageId_fkey";
    ALTER TABLE "DesignReport" ALTER COLUMN "portfolioImageId" DROP NOT NULL;
    ALTER TABLE "DesignReport"
      ADD CONSTRAINT "DesignReport_portfolioImageId_fkey"
      FOREIGN KEY ("portfolioImageId") REFERENCES "PortfolioImage"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;

    ALTER TABLE "DesignReport" DROP CONSTRAINT IF EXISTS "DesignReport_reporterId_portfolioImageId_key";
    DROP INDEX IF EXISTS "DesignReport_reporterId_portfolioImageId_key";
    CREATE UNIQUE INDEX IF NOT EXISTS "DesignReport_reporterId_designId_key"
      ON "DesignReport"("reporterId", "designId");
    CREATE INDEX IF NOT EXISTS "DesignReport_designId_idx" ON "DesignReport"("designId");

    IF to_regclass('public."PortfolioImage"') IS NOT NULL THEN
      DROP TRIGGER IF EXISTS "DesignReport_resolve_on_design_delete" ON "PortfolioImage";
      CREATE TRIGGER "DesignReport_resolve_on_design_delete"
      BEFORE DELETE ON "PortfolioImage"
      FOR EACH ROW
      EXECUTE FUNCTION "resolve_design_reports_before_delete"();
    END IF;
  END IF;

  IF to_regclass('public."AdminAuditLog"') IS NOT NULL THEN
    ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "actorUsername" TEXT NOT NULL DEFAULT '';
    ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "actorName" TEXT NOT NULL DEFAULT '';
    ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "targetUserId" TEXT;
    ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "targetUsername" TEXT;
    ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "targetName" TEXT;

    IF to_regclass('public."User"') IS NOT NULL
       AND to_regclass('public."ClientProfile"') IS NOT NULL
       AND to_regclass('public."NailTechProfile"') IS NOT NULL THEN
      UPDATE "AdminAuditLog" AS entry
      SET
        "actorUsername" = actor.username,
        "actorName" = COALESCE(
          NULLIF(BTRIM(client_profile."fullName"), ''),
          NULLIF(BTRIM(tech_profile."businessName"), ''),
          actor.username
        )
      FROM "User" AS actor
      LEFT JOIN "ClientProfile" AS client_profile ON client_profile."userId" = actor.id
      LEFT JOIN "NailTechProfile" AS tech_profile ON tech_profile."userId" = actor.id
      WHERE entry."actorId" = actor.id
        AND entry."actorUsername" = '';

      UPDATE "AdminAuditLog" AS entry
      SET
        "targetUserId" = target.id,
        "targetUsername" = target.username,
        "targetName" = COALESCE(
          NULLIF(BTRIM(client_profile."fullName"), ''),
          NULLIF(BTRIM(tech_profile."businessName"), ''),
          target.username
        )
      FROM "User" AS target
      LEFT JOIN "ClientProfile" AS client_profile ON client_profile."userId" = target.id
      LEFT JOIN "NailTechProfile" AS tech_profile ON tech_profile."userId" = target.id
      WHERE entry."targetType" = 'User'
        AND entry."targetId" = target.id
        AND entry."targetUserId" IS NULL;
    ELSIF to_regclass('public."User"') IS NOT NULL THEN
      UPDATE "AdminAuditLog" AS entry
      SET
        "actorUsername" = actor.username,
        "actorName" = actor.username
      FROM "User" AS actor
      WHERE entry."actorId" = actor.id
        AND entry."actorUsername" = '';

      UPDATE "AdminAuditLog" AS entry
      SET
        "targetUserId" = target.id,
        "targetUsername" = target.username,
        "targetName" = target.username
      FROM "User" AS target
      WHERE entry."targetType" = 'User'
        AND entry."targetId" = target.id
        AND entry."targetUserId" IS NULL;
    END IF;
  END IF;
END
$migration$;
