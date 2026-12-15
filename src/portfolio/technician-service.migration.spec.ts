import { execFileSync } from 'child_process';
import { readdirSync } from 'fs';
import { join } from 'path';

const adminUrl =
  process.env.DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:5432/postgres';
const databaseName = 'nail_portfolio_migrate';

function databaseUrl(name: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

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

describe('technician service migration', () => {
  const migratedUrl = databaseUrl(databaseName);

  beforeAll(() => {
    psql(
      adminUrl,
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${databaseName}' AND pid <> pg_backend_pid()`,
    );
    psql(adminUrl, `DROP DATABASE IF EXISTS "${databaseName}"`);
    psql(adminUrl, `CREATE DATABASE "${databaseName}"`);

    const migrationsDir = join(process.cwd(), 'prisma/migrations');
    const latest = '20261215160000_technician_service_prices';
    const folders = readdirSync(migrationsDir)
      .filter((name) => name !== 'migration_lock.toml' && name !== latest)
      .sort();
    for (const folder of folders) {
      psqlFile(migratedUrl, join(migrationsDir, folder, 'migration.sql'));
    }

    psql(
      migratedUrl,
      `
      INSERT INTO "User" (id, username, password, email, "phoneNumber", role)
      VALUES
        ('tech-a', 'maya', 'hash', 'maya@example.com', '5550001', 'NAIL_TECH'),
        ('tech-b', 'lana', 'hash', 'lana@example.com', '5550002', 'NAIL_TECH');
      INSERT INTO "Service"
        (id, name, description, "durationMinutes", price, "isActive", "updatedAt")
      VALUES
        ('svc-gel', 'Gel manicure', 'Shape and color', 60, 55, true, CURRENT_TIMESTAMP),
        ('svc-acrylic', 'Acrylic full set', 'Full set', 120, 90, true, CURRENT_TIMESTAMP);
      INSERT INTO "PortfolioImage" (id, "techId", key, url)
      VALUES
        ('design-old', 'tech-a', 'portfolio/old.jpg', 'https://cdn.example/old.jpg'),
        ('design-gel', 'tech-a', 'portfolio/gel.jpg', 'https://cdn.example/gel.jpg'),
        ('design-acrylic', 'tech-a', 'portfolio/acrylic.jpg', 'https://cdn.example/acrylic.jpg');
    `,
    );

    psqlFile(migratedUrl, join(migrationsDir, latest, 'migration.sql'));
  });

  afterAll(() => {
    psql(
      adminUrl,
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${databaseName}' AND pid <> pg_backend_pid()`,
    );
    psql(adminUrl, `DROP DATABASE IF EXISTS "${databaseName}"`);
  });

  it('keeps existing catalog prices and leaves current photos unpriced', () => {
    expect(
      psql(
        migratedUrl,
        `SELECT price::text || '|' || "durationMinutes"::text FROM "Service" WHERE id = 'svc-gel'`,
      ),
    ).toBe('55|60');
    expect(
      psql(
        migratedUrl,
        `SELECT "technicianServiceId" IS NULL FROM "PortfolioImage" WHERE id = 'design-old'`,
      ),
    ).toBe('t');
    expect(
      psql(migratedUrl, `SELECT count(*)::text FROM "TechnicianService"`),
    ).toBe('0');
  });

  it('stores two designs at different prices and rejects another technician’s service', () => {
    psql(
      migratedUrl,
      `
      INSERT INTO "TechnicianService"
        (id, "techId", "serviceId", price, "durationMinutes", "isActive", "updatedAt")
      VALUES
        ('offer-gel', 'tech-a', 'svc-gel', 85, 75, true, CURRENT_TIMESTAMP),
        ('offer-acrylic', 'tech-a', 'svc-acrylic', 120, 150, true, CURRENT_TIMESTAMP),
        ('offer-other', 'tech-b', 'svc-gel', 70, 60, true, CURRENT_TIMESTAMP);
      UPDATE "PortfolioImage" SET "technicianServiceId" = 'offer-gel' WHERE id = 'design-gel';
      UPDATE "PortfolioImage" SET "technicianServiceId" = 'offer-acrylic' WHERE id = 'design-acrylic';
    `,
    );

    expect(
      psql(
        migratedUrl,
        `
        SELECT d.id || '|' || t.price::text || '|' || t."durationMinutes"::text
        FROM "PortfolioImage" d
        JOIN "TechnicianService" t ON t.id = d."technicianServiceId"
        WHERE d.id IN ('design-gel', 'design-acrylic')
        ORDER BY d.id
      `,
      ),
    ).toBe('design-acrylic|120|150\ndesign-gel|85|75');

    expect(
      psql(
        migratedUrl,
        `SELECT "technicianServiceId" IS NULL FROM "PortfolioImage" WHERE id = 'design-old'`,
      ),
    ).toBe('t');

    let rejected = false;
    try {
      psql(
        migratedUrl,
        `UPDATE "PortfolioImage" SET "technicianServiceId" = 'offer-other' WHERE id = 'design-gel'`,
      );
    } catch (error) {
      rejected = true;
      const stderr =
        error instanceof Error && 'stderr' in error
          ? String(error.stderr)
          : String(error);
      expect(stderr).toContain(
        'PortfolioImage_technician_service_same_tech_fkey',
      );
    }
    expect(rejected).toBe(true);
  });
});
