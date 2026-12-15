-- Image metadata for uploads. Existing portfolio keys, urls, and avatars are not rewritten.

CREATE TYPE "public"."ImagePurpose" AS ENUM ('AVATAR', 'COVER', 'PORTFOLIO', 'INSPIRATION', 'APPOINTMENT_REFERENCE');
CREATE TYPE "public"."ImageVisibility" AS ENUM ('PUBLIC', 'PRIVATE');

CREATE TABLE "public"."StoredImage" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "purpose" "public"."ImagePurpose" NOT NULL,
    "visibility" "public"."ImageVisibility" NOT NULL,
    "bucket" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "thumbnailKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "portfolioImageId" TEXT,
    "appointmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredImage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StoredImage_objectKey_key" ON "public"."StoredImage"("objectKey");
CREATE INDEX "StoredImage_ownerId_purpose_idx" ON "public"."StoredImage"("ownerId", "purpose");
CREATE INDEX "StoredImage_portfolioImageId_idx" ON "public"."StoredImage"("portfolioImageId");
CREATE INDEX "StoredImage_appointmentId_idx" ON "public"."StoredImage"("appointmentId");

ALTER TABLE "public"."StoredImage" ADD CONSTRAINT "StoredImage_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."StoredImage" ADD CONSTRAINT "StoredImage_portfolioImageId_fkey" FOREIGN KEY ("portfolioImageId") REFERENCES "public"."PortfolioImage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."StoredImage" ADD CONSTRAINT "StoredImage_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "public"."Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
