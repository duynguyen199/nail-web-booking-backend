-- Design details, private inspiration shares, and single-use MFA recovery codes.
-- Guards let this file no-op when an older image-preservation test applies it
-- before PortfolioImage and StoredImage exist. A normal migrate runs it after.

DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DesignPublication') THEN
    CREATE TYPE "DesignPublication" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DesignAudience') THEN
    CREATE TYPE "DesignAudience" AS ENUM ('PUBLIC', 'PRIVATE');
  END IF;

  IF to_regclass('public."PortfolioImage"') IS NOT NULL THEN
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "name" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "description" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "shape" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "length" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "colors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "technique" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "finish" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "style" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "occasion" TEXT;
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "publication" "DesignPublication" NOT NULL DEFAULT 'PUBLISHED';
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "audience" "DesignAudience" NOT NULL DEFAULT 'PUBLIC';
    ALTER TABLE "PortfolioImage" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
    CREATE INDEX IF NOT EXISTS "PortfolioImage_publication_audience_idx"
      ON "PortfolioImage"("publication", "audience");
  END IF;

  IF to_regclass('public."StoredImage"') IS NOT NULL THEN
    ALTER TABLE "StoredImage" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;
  END IF;

  IF to_regclass('public."User"') IS NOT NULL
    AND to_regclass('public."MfaRecoveryCode"') IS NULL THEN
    CREATE TABLE "MfaRecoveryCode" (
      "id" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "codeHash" TEXT NOT NULL,
      "usedAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("id")
    );
    CREATE INDEX "MfaRecoveryCode_userId_usedAt_idx"
      ON "MfaRecoveryCode"("userId", "usedAt");
    ALTER TABLE "MfaRecoveryCode"
      ADD CONSTRAINT "MfaRecoveryCode_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF to_regclass('public."StoredImage"') IS NOT NULL
    AND to_regclass('public."User"') IS NOT NULL
    AND to_regclass('public."InspirationShare"') IS NULL THEN
    CREATE TABLE "InspirationShare" (
      "id" TEXT NOT NULL,
      "imageId" TEXT NOT NULL,
      "ownerId" TEXT NOT NULL,
      "technicianId" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "InspirationShare_pkey" PRIMARY KEY ("id")
    );
    CREATE UNIQUE INDEX "InspirationShare_imageId_technicianId_key"
      ON "InspirationShare"("imageId", "technicianId");
    CREATE INDEX "InspirationShare_ownerId_idx" ON "InspirationShare"("ownerId");
    CREATE INDEX "InspirationShare_technicianId_idx" ON "InspirationShare"("technicianId");
    ALTER TABLE "InspirationShare"
      ADD CONSTRAINT "InspirationShare_imageId_fkey"
      FOREIGN KEY ("imageId") REFERENCES "StoredImage"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
    ALTER TABLE "InspirationShare"
      ADD CONSTRAINT "InspirationShare_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
    ALTER TABLE "InspirationShare"
      ADD CONSTRAINT "InspirationShare_technicianId_fkey"
      FOREIGN KEY ("technicianId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END
$migration$;
