import { execFileSync } from 'child_process';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const FRESH = 'nail_test_integrated_fresh';
const UPGRADE = 'nail_test_integrated_upgrade';
const MIGRATIONS = join(process.cwd(), 'prisma/migrations');
const FIRST_NEW = '20261215153000_add_checked_in_appointment_status';

function psql(connectionString: string, sql: string): string {
  return execFileSync(
    'psql',
    [connectionString, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

function psqlFile(connectionString: string, file: string): void {
  execFileSync(
    'psql',
    [connectionString, '-v', 'ON_ERROR_STOP=1', '-f', file],
    { encoding: 'utf8' },
  );
}

function migrationFolders(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((name) => statSync(join(MIGRATIONS, name)).isDirectory())
    .sort();
}

describe('integrated migrations', () => {
  afterAll(() => {
    dropDisposableDatabase(FRESH);
    dropDisposableDatabase(UPGRADE);
  });

  it('applies every migration on an empty database', () => {
    const databaseUrl = recreateDisposableDatabase(FRESH);
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
    expect(psql(databaseUrl, `SELECT COUNT(*) FROM "_prisma_migrations"`)).toBe(
      String(migrationFolders().length),
    );
    expect(
      psql(
        databaseUrl,
        `SELECT to_regclass('public."TechnicianService"') IS NOT NULL`,
      ),
    ).toBe('t');
    expect(
      psql(
        databaseUrl,
        `SELECT to_regclass('public."AdminAuditLog"') IS NOT NULL`,
      ),
    ).toBe('t');
    expect(
      psql(
        databaseUrl,
        `SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`,
      ),
    ).toBe('btree_gist');
    expect(
      psql(
        databaseUrl,
        `SELECT tgname FROM pg_trigger WHERE tgname = 'DesignReport_resolve_on_design_delete'`,
      ),
    ).toBe('DesignReport_resolve_on_design_delete');
    expect(
      psql(
        databaseUrl,
        `SELECT confdeltype::text FROM pg_constraint WHERE conname = 'AdminAuditLog_actorId_fkey'`,
      ),
    ).toBe('n');
    expect(
      psql(
        databaseUrl,
        `SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'AppointmentStatus' AND enumlabel = 'CHECKED_IN'`,
      ),
    ).toBe('CHECKED_IN');
  });

  it('keeps existing users, services, photos, and appointments', () => {
    const databaseUrl = recreateDisposableDatabase(UPGRADE);
    const folders = migrationFolders();
    const baseline = folders.filter((name) => name < FIRST_NEW);
    const added = folders.filter((name) => name >= FIRST_NEW);
    for (const name of baseline) {
      psqlFile(databaseUrl, join(MIGRATIONS, name, 'migration.sql'));
    }
    psql(
      databaseUrl,
      `
      INSERT INTO "User" (id, username, password, email, "phoneNumber", role)
      VALUES ('user-old', 'olduser', 'stored-hash', 'old@example.com', '+12025550199', 'NAIL_TECH');
      INSERT INTO "Service"
        (id, name, description, "durationMinutes", price, "isActive", "updatedAt")
      VALUES ('svc-old', 'Classic manicure', 'Shape and polish', 45, 40, true, CURRENT_TIMESTAMP);
      INSERT INTO "PortfolioImage" (id, "techId", key, url)
      VALUES ('photo-old', 'user-old', 'portfolio/old.jpg', 'https://cdn.example/old.jpg');
      INSERT INTO "Appointment"
        (id, "clientId", "techId", "serviceId", "startAt", "endAt", status)
      VALUES (
        'appt-old', 'user-old', 'user-old', 'svc-old',
        '2026-12-20T15:00:00Z', '2026-12-20T16:00:00Z', 'PENDING'
      );
      INSERT INTO "Notification" (id, "userId", type, title)
      VALUES ('note-old', 'user-old', 'GENERAL', 'Kept');
    `,
    );

    for (const name of added) {
      psqlFile(databaseUrl, join(MIGRATIONS, name, 'migration.sql'));
    }

    expect(
      psql(
        databaseUrl,
        `SELECT username || '|' || password || '|' || email || '|' || role FROM "User" WHERE id = 'user-old'`,
      ),
    ).toBe('olduser|stored-hash|old@example.com|NAIL_TECH');
    expect(
      psql(
        databaseUrl,
        `SELECT price::text || '|' || "durationMinutes"::text || '|' || name FROM "Service" WHERE id = 'svc-old'`,
      ),
    ).toBe('40|45|Classic manicure');
    expect(
      psql(
        databaseUrl,
        `SELECT key || '|' || ("technicianServiceId" IS NULL)::text FROM "PortfolioImage" WHERE id = 'photo-old'`,
      ),
    ).toBe('portfolio/old.jpg|true');
    expect(
      psql(
        databaseUrl,
        `SELECT status::text FROM "Appointment" WHERE id = 'appt-old'`,
      ),
    ).toBe('PENDING');
    expect(
      psql(
        databaseUrl,
        `SELECT "serviceName" || '|' || price::text || '|' || "durationMinutes"::text || '|' || currency FROM "Appointment" WHERE id = 'appt-old'`,
      ),
    ).toBe('Classic manicure|40|45|USD');
    expect(
      psql(
        databaseUrl,
        `SELECT "accountStatus"::text || '|' || "technicianStatus"::text || '|' || ("emailVerifiedAt" IS NOT NULL)::text FROM "User" WHERE id = 'user-old'`,
      ),
    ).toBe('ACTIVE|APPROVED|true');
    expect(
      psql(
        databaseUrl,
        `SELECT "categoryId" IS NULL FROM "Service" WHERE id = 'svc-old'`,
      ),
    ).toBe('t');
    expect(
      psql(
        databaseUrl,
        `SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`,
      ),
    ).toBe('btree_gist');
    expect(
      psql(
        databaseUrl,
        `SELECT tgname FROM pg_trigger WHERE tgname = 'DesignReport_resolve_on_design_delete'`,
      ),
    ).toBe('DesignReport_resolve_on_design_delete');
    expect(
      psql(
        databaseUrl,
        `SELECT confdeltype::text FROM pg_constraint WHERE conname = 'AdminAuditLog_actorId_fkey'`,
      ),
    ).toBe('n');
    expect(
      psql(
        databaseUrl,
        `SELECT title || '|' || ("dedupeKey" IS NULL)::text FROM "Notification" WHERE id = 'note-old'`,
      ),
    ).toBe('Kept|true');
    expect(
      psql(
        databaseUrl,
        `SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'NotificationOutbox' AND column_name IN ('claimedAt', 'claimToken', 'nextAttemptAt', 'deadLetteredAt')`,
      ),
    ).toBe('4');
  });
});
