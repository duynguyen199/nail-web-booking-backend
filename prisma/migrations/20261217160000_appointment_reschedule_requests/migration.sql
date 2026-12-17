-- Technician proposals to move a confirmed appointment.
-- New notification labels are not inserted in this migration. PostgreSQL
-- cannot use an enum value added in the same transaction.

ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULE_REQUESTED';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULE_ACCEPTED';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULE_DECLINED';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULE_WITHDRAWN';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULE_EXPIRED';
ALTER TYPE "NotificationType" ADD VALUE 'APPOINTMENT_RESCHEDULE_UNAVAILABLE';

CREATE TYPE "RescheduleRequestStatus" AS ENUM (
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'EXPIRED',
  'WITHDRAWN',
  'SUPERSEDED'
);

CREATE TABLE "AppointmentRescheduleRequest" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "technicianId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "originalStartAt" TIMESTAMP(3) NOT NULL,
  "originalEndAt" TIMESTAMP(3) NOT NULL,
  "proposedStartAt" TIMESTAMP(3) NOT NULL,
  "proposedEndAt" TIMESTAMP(3) NOT NULL,
  "delayMinutes" INTEGER NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "personalizedMessage" TEXT NOT NULL DEFAULT '',
  "status" "RescheduleRequestStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AppointmentRescheduleRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AppointmentRescheduleRequest_appointmentId_status_idx"
  ON "AppointmentRescheduleRequest"("appointmentId", "status");
CREATE INDEX "AppointmentRescheduleRequest_technicianId_status_idx"
  ON "AppointmentRescheduleRequest"("technicianId", "status");
CREATE INDEX "AppointmentRescheduleRequest_clientId_status_idx"
  ON "AppointmentRescheduleRequest"("clientId", "status");
CREATE INDEX "AppointmentRescheduleRequest_expiresAt_status_idx"
  ON "AppointmentRescheduleRequest"("expiresAt", "status");

CREATE UNIQUE INDEX "AppointmentRescheduleRequest_one_pending"
  ON "AppointmentRescheduleRequest"("appointmentId")
  WHERE "status" = 'PENDING';

ALTER TABLE "AppointmentRescheduleRequest"
  ADD CONSTRAINT "AppointmentRescheduleRequest_appointmentId_fkey"
  FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AppointmentRescheduleRequest"
  ADD CONSTRAINT "AppointmentRescheduleRequest_technicianId_fkey"
  FOREIGN KEY ("technicianId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AppointmentRescheduleRequest"
  ADD CONSTRAINT "AppointmentRescheduleRequest_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "AppointmentRescheduleRequest"
  ADD CONSTRAINT "RescheduleRequest_no_proposed_overlap"
  EXCLUDE USING gist (
    "technicianId" WITH =,
    tsrange("proposedStartAt", "proposedEndAt", '[)') WITH &&
  )
  WHERE ("status" = 'PENDING');
