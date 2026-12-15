-- Account status, technician approval, and session tokens.
-- Existing rows keep their username, password, email, phone, role, and avatar.
-- Existing accounts are marked verified so current users can still sign in.
-- Existing nail technicians are marked approved so current technician access is unchanged.

CREATE TYPE "public"."AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DISABLED');

CREATE TYPE "public"."TechnicianApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');

CREATE TYPE "public"."OneTimeTokenPurpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET');

ALTER TABLE "public"."User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);
ALTER TABLE "public"."User" ADD COLUMN "accountStatus" "public"."AccountStatus" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "public"."User" ADD COLUMN "technicianStatus" "public"."TechnicianApprovalStatus";

UPDATE "public"."User"
SET "emailVerifiedAt" = "createdAt"
WHERE "emailVerifiedAt" IS NULL;

UPDATE "public"."User"
SET "technicianStatus" = 'APPROVED'
WHERE "role" = 'NAIL_TECH' AND "technicianStatus" IS NULL;

CREATE TABLE "public"."RefreshSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."OneTimeToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" "public"."OneTimeTokenPurpose" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OneTimeToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RefreshSession_tokenHash_key" ON "public"."RefreshSession"("tokenHash");
CREATE INDEX "RefreshSession_userId_idx" ON "public"."RefreshSession"("userId");
CREATE INDEX "RefreshSession_familyId_idx" ON "public"."RefreshSession"("familyId");

CREATE UNIQUE INDEX "OneTimeToken_tokenHash_key" ON "public"."OneTimeToken"("tokenHash");
CREATE INDEX "OneTimeToken_userId_purpose_idx" ON "public"."OneTimeToken"("userId", "purpose");

ALTER TABLE "public"."RefreshSession"
ADD CONSTRAINT "RefreshSession_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."OneTimeToken"
ADD CONSTRAINT "OneTimeToken_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
