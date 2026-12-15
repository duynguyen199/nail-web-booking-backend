import { execFileSync } from 'child_process';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const PRESERVE = 'nail_test_admin_preserve';
const ADMIN_MIGRATION = '20261215230000_account_admin';

describe('admin migration', () => {
  afterAll(() => {
    dropDisposableDatabase(PRESERVE);
  });

  it('keeps existing users, services, and portfolio images', () => {
    const databaseUrl = recreateDisposableDatabase(PRESERVE);
    const root = join(process.cwd(), 'prisma/migrations');
    const earlier = readdirSync(root)
      .filter(
        (name) =>
          name !== ADMIN_MIGRATION && statSync(join(root, name)).isDirectory(),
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
      [databaseUrl, '-v', 'ON_ERROR_STOP=1', '-c', seedSql()],
      { encoding: 'utf8' },
    );
    execFileSync(
      'psql',
      [
        databaseUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        join(root, ADMIN_MIGRATION, 'migration.sql'),
      ],
      { encoding: 'utf8' },
    );

    const row = execFileSync(
      'psql',
      [
        databaseUrl,
        '-t',
        '-A',
        '-c',
        `SELECT u.password || '|' || u.email || '|' || s.name || '|' || COALESCE(s."categoryId", '') || '|' || i.url || '|' || (SELECT COUNT(*) FROM "AdminAuditLog") FROM "User" u JOIN "Service" s ON true JOIN "PortfolioImage" i ON i."techId" = u.id`,
      ],
      { encoding: 'utf8' },
    ).trim();

    expect(row).toBe(
      'existing-password-hash|tech.kept@example.com|Gel manicure||https://example.com/kept.jpg|0',
    );
  });
});

function seedSql(): string {
  return `
    INSERT INTO "User" (
      id, username, password, email, "phoneNumber", role, "avatarUrl",
      "createdAt", "emailVerifiedAt", "accountStatus", "technicianStatus"
    ) VALUES (
      '11111111-1111-4111-8111-111111111111',
      'tech_kept',
      'existing-password-hash',
      'tech.kept@example.com',
      '+12025550111',
      'NAIL_TECH',
      'https://example.com/avatar.jpg',
      TIMESTAMP '2024-01-02 03:04:05',
      TIMESTAMP '2024-01-02 03:04:05',
      'ACTIVE',
      'APPROVED'
    );
    INSERT INTO "Service" (
      id, name, description, "durationMinutes", price, "isActive", "createdAt", "updatedAt"
    ) VALUES (
      '44444444-4444-4444-8444-444444444444',
      'Gel manicure',
      'Existing service',
      45,
      40,
      true,
      TIMESTAMP '2024-01-02 03:04:05',
      TIMESTAMP '2024-01-02 03:04:05'
    );
    INSERT INTO "PortfolioImage" (id, "techId", key, url, "createdAt")
    VALUES (
      '33333333-3333-4333-8333-333333333333',
      '11111111-1111-4111-8111-111111111111',
      'kept-key',
      'https://example.com/kept.jpg',
      TIMESTAMP '2024-01-02 03:04:05'
    );
  `;
}
