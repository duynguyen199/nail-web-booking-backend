-- Booking snapshots, rescheduling, and a database lock against overlapping appointments.
-- Enum values added here are not used later in this file. PostgreSQL cannot use a
-- value added in the same transaction.

ALTER TYPE "AppointmentStatus" ADD VALUE 'RESCHEDULED';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_NO_SHOW';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULED';

ALTER TABLE "Appointment"
  ADD COLUMN "technicianServiceId" TEXT,
  ADD COLUMN "portfolioImageId" TEXT,
  ADD COLUMN "rescheduledFromId" TEXT,
  ADD COLUMN "serviceName" TEXT NOT NULL DEFAULT 'Service',
  ADD COLUMN "price" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "durationMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reminderSentAt" TIMESTAMP(3);

UPDATE "Appointment" AS appointment
SET
  "serviceName" = service.name,
  "price" = service.price,
  "durationMinutes" = service."durationMinutes"
FROM "Service" AS service
WHERE appointment."serviceId" = service.id;

CREATE UNIQUE INDEX "Appointment_rescheduledFromId_key" ON "Appointment"("rescheduledFromId");
CREATE INDEX "Appointment_technicianServiceId_idx" ON "Appointment"("technicianServiceId");
CREATE INDEX "Appointment_portfolioImageId_idx" ON "Appointment"("portfolioImageId");

DO $$
BEGIN
  IF to_regclass('public."TechnicianService"') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_technicianServiceId_fkey" FOREIGN KEY ("technicianServiceId") REFERENCES "TechnicianService"("id") ON DELETE SET NULL ON UPDATE CASCADE';
  END IF;
END $$;

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_portfolioImageId_fkey"
  FOREIGN KEY ("portfolioImageId") REFERENCES "PortfolioImage"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_rescheduledFromId_fkey"
  FOREIGN KEY ("rescheduledFromId") REFERENCES "Appointment"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_no_overlap"
  EXCLUDE USING gist (
    "techId" WITH =,
    tsrange("startAt", "endAt", '[)') WITH &&
  )
  WHERE (
    status = 'PENDING'::"AppointmentStatus"
    OR status = 'CONFIRMED'::"AppointmentStatus"
  );

-- Include CHECKED_IN when that status already exists. The statement is dynamic so
-- a database that has not added the value yet can still apply this migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum
    JOIN pg_type ON pg_type.oid = pg_enum.enumtypid
    WHERE pg_type.typname = 'AppointmentStatus'
      AND pg_enum.enumlabel = 'CHECKED_IN'
  ) THEN
    EXECUTE 'ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_no_overlap"';
    EXECUTE 'ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_no_overlap" EXCLUDE USING gist ("techId" WITH =, tsrange("startAt", "endAt", ''[)'') WITH &&) WHERE (status = ''PENDING''::"AppointmentStatus" OR status = ''CONFIRMED''::"AppointmentStatus" OR status = ''CHECKED_IN''::"AppointmentStatus")';
  END IF;
END $$;

CREATE TABLE "NotificationOutbox" (
  "id" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "queue" TEXT NOT NULL,
  "jobName" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "runAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationOutbox_dedupeKey_key" ON "NotificationOutbox"("dedupeKey");
CREATE INDEX "NotificationOutbox_deliveredAt_runAt_idx" ON "NotificationOutbox"("deliveredAt", "runAt");
