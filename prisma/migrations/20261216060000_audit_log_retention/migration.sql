-- Keep audit history when the acting account is deleted.
-- The actor id, display name, action, time, and target stay on the row.

CREATE OR REPLACE FUNCTION "admin_audit_record_actor"()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF NEW."recordedActorId" IS NULL OR NEW."recordedActorId" = '' THEN
    NEW."recordedActorId" := COALESCE(NEW."actorId", '');
  END IF;
  RETURN NEW;
END;
$fn$;

DO $migration$
BEGIN
  IF to_regclass('public."AdminAuditLog"') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "AdminAuditLog" ADD COLUMN IF NOT EXISTS "recordedActorId" TEXT;
  UPDATE "AdminAuditLog"
  SET "recordedActorId" = "actorId"
  WHERE ("recordedActorId" IS NULL OR "recordedActorId" = '')
    AND "actorId" IS NOT NULL;
  UPDATE "AdminAuditLog"
  SET "recordedActorId" = ''
  WHERE "recordedActorId" IS NULL;
  ALTER TABLE "AdminAuditLog" ALTER COLUMN "recordedActorId" SET DEFAULT '';
  ALTER TABLE "AdminAuditLog" ALTER COLUMN "recordedActorId" SET NOT NULL;

  ALTER TABLE "AdminAuditLog" DROP CONSTRAINT IF EXISTS "AdminAuditLog_actorId_fkey";
  ALTER TABLE "AdminAuditLog" ALTER COLUMN "actorId" DROP NOT NULL;
  ALTER TABLE "AdminAuditLog"
    ADD CONSTRAINT "AdminAuditLog_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

  DROP TRIGGER IF EXISTS "AdminAuditLog_record_actor" ON "AdminAuditLog";
  CREATE TRIGGER "AdminAuditLog_record_actor"
  BEFORE INSERT ON "AdminAuditLog"
  FOR EACH ROW
  EXECUTE FUNCTION "admin_audit_record_actor"();
END
$migration$;
