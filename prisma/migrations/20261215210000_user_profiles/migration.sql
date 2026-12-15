-- Client profiles and the extra technician profile fields.
-- Existing users, passwords, emails, avatars, bios, experience, and portfolio rows stay in place.

ALTER TABLE "public"."NailTechProfile" ADD COLUMN "businessName" TEXT;
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "description" TEXT;
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "profilePictureUrl" TEXT;
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "coverImageUrl" TEXT;
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "specialties" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "location" TEXT;
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "timeZone" TEXT;
ALTER TABLE "public"."NailTechProfile" ADD COLUMN "socialLinks" JSONB;

CREATE TABLE "public"."ClientProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fullName" TEXT,
    "nailPreferences" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."ClientFavoriteDesign" (
    "id" TEXT NOT NULL,
    "clientProfileId" TEXT NOT NULL,
    "portfolioImageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientFavoriteDesign_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientProfile_userId_key" ON "public"."ClientProfile"("userId");
CREATE UNIQUE INDEX "ClientFavoriteDesign_clientProfileId_portfolioImageId_key" ON "public"."ClientFavoriteDesign"("clientProfileId", "portfolioImageId");
CREATE INDEX "ClientFavoriteDesign_clientProfileId_idx" ON "public"."ClientFavoriteDesign"("clientProfileId");

ALTER TABLE "public"."ClientProfile"
ADD CONSTRAINT "ClientProfile_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."ClientFavoriteDesign"
ADD CONSTRAINT "ClientFavoriteDesign_clientProfileId_fkey"
FOREIGN KEY ("clientProfileId") REFERENCES "public"."ClientProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."ClientFavoriteDesign"
ADD CONSTRAINT "ClientFavoriteDesign_portfolioImageId_fkey"
FOREIGN KEY ("portfolioImageId") REFERENCES "public"."PortfolioImage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
