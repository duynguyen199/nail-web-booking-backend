import { execFileSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const preserveDatabase = 'nail_test_checked_in_preserve';
const deployDatabase = 'nail_test_checked_in_deploy';
const migrationName = '20261215153000_add_checked_in_appointment_status';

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
    {
      encoding: 'utf8',
    },
  );
}

describe('CHECKED_IN appointment status migration', () => {
  const migrationsDir = join(process.cwd(), 'prisma/migrations');
  let preservedUrl = '';

  beforeAll(() => {
    preservedUrl = recreateDisposableDatabase(preserveDatabase);
    const folders = readdirSync(migrationsDir)
      .filter(
        (name) => name !== 'migration_lock.toml' && name !== migrationName,
      )
      .sort();
    for (const folder of folders) {
      psqlFile(preservedUrl, join(migrationsDir, folder, 'migration.sql'));
    }

    psql(
      preservedUrl,
      `
      INSERT INTO "User" (id, username, password, email, "phoneNumber", role)
      VALUES
        ('client-1', 'ava', 'hash', 'ava@example.com', '5551001', 'CLIENT'),
        ('tech-a', 'maya', 'hash', 'maya@example.com', '5551002', 'NAIL_TECH');
      INSERT INTO "Service"
        (id, name, description, "durationMinutes", price, "isActive", "updatedAt")
      VALUES
        ('svc-gel', 'Gel manicure', 'Shape and color', 60, 55, true, CURRENT_TIMESTAMP);
      INSERT INTO "Appointment"
        (id, "clientId", "techId", "serviceId", "startAt", "endAt", status, reason)
      VALUES
        (
          'appt-1',
          'client-1',
          'tech-a',
          'svc-gel',
          '2026-06-01 15:00:00',
          '2026-06-01 16:00:00',
          'PENDING',
          'Existing booking'
        );
    `,
    );

    psqlFile(preservedUrl, join(migrationsDir, migrationName, 'migration.sql'));
  });

  afterAll(() => {
    dropDisposableDatabase(preserveDatabase);
    dropDisposableDatabase(deployDatabase);
  });

  it('keeps existing appointments and catalog rows when the status is added', () => {
    expect(
      psql(
        preservedUrl,
        `SELECT status || '|' || reason FROM "Appointment" WHERE id = 'appt-1'`,
      ),
    ).toBe('PENDING|Existing booking');
    expect(
      psql(
        preservedUrl,
        `SELECT price::text || '|' || "durationMinutes"::text FROM "Service" WHERE id = 'svc-gel'`,
      ),
    ).toBe('55|60');
    expect(psql(preservedUrl, `SELECT count(*)::text FROM "User"`)).toBe('2');
    psql(
      preservedUrl,
      `UPDATE "Appointment" SET status = 'CHECKED_IN' WHERE id = 'appt-1'`,
    );
    expect(
      psql(
        preservedUrl,
        `SELECT status FROM "Appointment" WHERE id = 'appt-1'`,
      ),
    ).toBe('CHECKED_IN');
  });

  it('applies through Prisma migrate deploy on an empty database', () => {
    const deployedUrl = recreateDisposableDatabase(deployDatabase);
    const output = execFileSync(
      'pnpm',
      ['exec', 'prisma', 'migrate', 'deploy'],
      {
        cwd: process.cwd(),
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: deployedUrl },
      },
    );
    expect(output).toContain(migrationName);
    expect(
      psql(
        deployedUrl,
        `SELECT enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'AppointmentStatus' AND enumlabel = 'CHECKED_IN'`,
      ),
    ).toBe('CHECKED_IN');
  });
});
