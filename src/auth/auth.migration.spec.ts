import { execFileSync } from 'child_process';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  assertDisposableDatabaseName,
  disposableDatabaseUrl,
  dropDisposableDatabase,
  maintenanceUrl,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const PRESERVE = 'nail_test_auth_preserve';
const UNMARKED = 'nail_test_auth_unmarked';

describe('auth migration', () => {
  afterAll(() => {
    dropDisposableDatabase(PRESERVE);
    dropUnmarkedProbe();
  });

  it('refuses to replace a development or production database', () => {
    for (const name of [
      'postgres',
      'template0',
      'template1',
      'nail_booking',
      'production',
      'dev',
    ]) {
      expect(() => assertDisposableDatabaseName(name)).toThrow(
        /Refusing to drop/,
      );
    }
  });

  it('does not drop an existing database this suite did not create', () => {
    dropUnmarkedProbe();
    execFileSync(
      'psql',
      [
        maintenanceUrl(),
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `CREATE DATABASE "${UNMARKED}"`,
      ],
      { encoding: 'utf8' },
    );
    try {
      expect(() => recreateDisposableDatabase(UNMARKED)).toThrow(
        /did not create it/,
      );
      const stillThere = execFileSync(
        'psql',
        [
          maintenanceUrl(),
          '-t',
          '-A',
          '-c',
          `SELECT 1 FROM pg_database WHERE datname = '${UNMARKED}'`,
        ],
        { encoding: 'utf8' },
      ).trim();
      expect(stillThere).toBe('1');
    } finally {
      dropUnmarkedProbe();
    }
  });

  it('keeps existing usernames, passwords, emails, and roles', () => {
    const databaseUrl = recreateDisposableDatabase(PRESERVE);
    const root = join(process.cwd(), 'prisma/migrations');
    const earlier = readdirSync(root)
      .filter(
        (name) =>
          name !== '20261215200000_auth_and_roles' &&
          statSync(join(root, name)).isDirectory(),
      )
      .sort();
    for (const name of earlier) {
      execFileSync(
        'psql',
        [
          databaseUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-f',
          join(root, name, 'migration.sql'),
        ],
        { encoding: 'utf8' },
      );
    }

    execFileSync(
      'psql',
      [databaseUrl, '-v', 'ON_ERROR_STOP=1', '-c', seedUsersSql()],
      { encoding: 'utf8' },
    );
    execFileSync(
      'psql',
      [
        databaseUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        join(root, '20261215200000_auth_and_roles', 'migration.sql'),
      ],
      { encoding: 'utf8' },
    );

    const rows = execFileSync(
      'psql',
      [
        databaseUrl,
        '-t',
        '-A',
        '-c',
        `SELECT username || '|' || password || '|' || email || '|' || role || '|' || COALESCE("avatarUrl", '') || '|' || "accountStatus" || '|' || COALESCE("technicianStatus"::text, '') || '|' || to_char("emailVerifiedAt", 'YYYY-MM-DD HH24:MI:SS') FROM "User" ORDER BY username`,
      ],
      { encoding: 'utf8' },
    )
      .trim()
      .split('\n');

    expect(rows).toEqual([
      'client_kept|existing-client-hash|client.kept@example.com|CLIENT|https://example.com/client.jpg|ACTIVE||2024-01-02 03:04:05',
      'tech_kept|existing-tech-hash|tech.kept@example.com|NAIL_TECH|https://example.com/tech.jpg|ACTIVE|APPROVED|2024-01-02 03:04:05',
    ]);
    expect(disposableDatabaseUrl(PRESERVE)).toContain(PRESERVE);
  });
});

function seedUsersSql(): string {
  return `
    INSERT INTO "User" (
      id, username, password, email, "phoneNumber", role, "avatarUrl", "createdAt"
    ) VALUES
    (
      '11111111-1111-4111-8111-111111111111',
      'tech_kept',
      'existing-tech-hash',
      'tech.kept@example.com',
      '+12025550111',
      'NAIL_TECH',
      'https://example.com/tech.jpg',
      TIMESTAMP '2024-01-02 03:04:05'
    ),
    (
      '22222222-2222-4222-8222-222222222222',
      'client_kept',
      'existing-client-hash',
      'client.kept@example.com',
      '+12025550112',
      'CLIENT',
      'https://example.com/client.jpg',
      TIMESTAMP '2024-01-02 03:04:05'
    );
  `;
}

function dropUnmarkedProbe(): void {
  const admin = maintenanceUrl();
  const exists = execFileSync(
    'psql',
    [
      admin,
      '-t',
      '-A',
      '-c',
      `SELECT 1 FROM pg_database WHERE datname = '${UNMARKED}'`,
    ],
    { encoding: 'utf8' },
  ).trim();
  if (exists !== '1') {
    return;
  }
  execFileSync(
    'psql',
    [
      admin,
      '-c',
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${UNMARKED}' AND pid <> pg_backend_pid()`,
    ],
    { encoding: 'utf8' },
  );
  execFileSync('psql', [admin, '-c', `DROP DATABASE "${UNMARKED}"`], {
    encoding: 'utf8',
  });
}
