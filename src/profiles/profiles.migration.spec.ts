import { execFileSync } from 'child_process';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from 'src/testing/isolated-database';

const PRESERVE = 'nail_test_profile_preserve';

describe('profile migration', () => {
  afterAll(() => {
    dropDisposableDatabase(PRESERVE);
  });

  it('keeps existing technician bios, users, and portfolio images', () => {
    const databaseUrl = recreateDisposableDatabase(PRESERVE);
    const root = join(process.cwd(), 'prisma/migrations');
    const earlier = readdirSync(root)
      .filter(
        (name) =>
          name !== '20261215210000_user_profiles' &&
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
        join(root, '20261215210000_user_profiles', 'migration.sql'),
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
        `SELECT u.password || '|' || u.email || '|' || COALESCE(u."avatarUrl", '') || '|' || p.bio || '|' || p."yearOfExp" || '|' || p."workingHours"::text || '|' || COALESCE(p."businessName", '') || '|' || p.specialties::text || '|' || i.url FROM "User" u JOIN "NailTechProfile" p ON p."userId" = u.id JOIN "PortfolioImage" i ON i."techId" = u.id`,
      ],
      { encoding: 'utf8' },
    ).trim();

    expect(row).toBe(
      'existing-password-hash|tech.kept@example.com|https://example.com/avatar.jpg|Existing bio|9|{"monday": ["09:00-17:00"]}||{}|https://example.com/kept.jpg',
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
    INSERT INTO "NailTechProfile" (
      id, "userId", bio, "yearOfExp", "ratingAvg", "bufferMinutes",
      "workingHours", "createdAt", "updatedAt"
    ) VALUES (
      '22222222-2222-4222-8222-222222222222',
      '11111111-1111-4111-8111-111111111111',
      'Existing bio',
      9,
      4.5,
      15,
      '{"monday": ["09:00-17:00"]}'::jsonb,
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
