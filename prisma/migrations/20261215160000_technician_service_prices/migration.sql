-- Technician-specific price and duration for an existing catalog service.
-- Existing Service and PortfolioImage rows are left in place.
-- PortfolioImage.technicianServiceId stays null, so current photos remain unpriced.

-- CreateTable
CREATE TABLE "public"."TechnicianService" (
    "id" TEXT NOT NULL,
    "techId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TechnicianService_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TechnicianService_techId_idx" ON "public"."TechnicianService"("techId");

-- CreateIndex
CREATE INDEX "TechnicianService_serviceId_idx" ON "public"."TechnicianService"("serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianService_techId_serviceId_key" ON "public"."TechnicianService"("techId", "serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianService_id_techId_key" ON "public"."TechnicianService"("id", "techId");

-- AddForeignKey
ALTER TABLE "public"."TechnicianService" ADD CONSTRAINT "TechnicianService_techId_fkey" FOREIGN KEY ("techId") REFERENCES "public"."User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."TechnicianService" ADD CONSTRAINT "TechnicianService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "public"."Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "public"."PortfolioImage" ADD COLUMN "technicianServiceId" TEXT;

-- CreateIndex
CREATE INDEX "PortfolioImage_technicianServiceId_idx" ON "public"."PortfolioImage"("technicianServiceId");

-- AddForeignKey
ALTER TABLE "public"."PortfolioImage" ADD CONSTRAINT "PortfolioImage_technicianServiceId_fkey" FOREIGN KEY ("technicianServiceId") REFERENCES "public"."TechnicianService"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A design can only reference a service priced by the same technician.
-- MATCH SIMPLE: a null technicianServiceId does not have to match, so unpriced photos stay valid.
ALTER TABLE "public"."PortfolioImage" ADD CONSTRAINT "PortfolioImage_technician_service_same_tech_fkey" FOREIGN KEY ("technicianServiceId", "techId") REFERENCES "public"."TechnicianService"("id", "techId") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "public"."TechnicianService" ADD CONSTRAINT "TechnicianService_price_duration_chk" CHECK ("price" >= 0 AND "durationMinutes" > 0);
