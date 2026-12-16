-- Optional authenticator secrets. Existing accounts stay signed in without MFA.
-- Administrator MFA is enforced by the application when ADMIN_MFA_REQUIRED is on.

DO $migration$
BEGIN
  IF to_regclass('public."User"') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaEnabled" BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "mfaSecret" TEXT;
END
$migration$;
