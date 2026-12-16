import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  dropDisposableDatabase,
  recreateDisposableDatabase,
} from './isolated-database';

describe('postgres backup and restore', () => {
  const sourceName = 'nail_test_backup_src';
  const targetName = 'nail_test_backup_dst';

  afterAll(() => {
    dropDisposableDatabase(sourceName);
    dropDisposableDatabase(targetName);
  });

  it('restores historical bookings and audit rows into an isolated database', () => {
    const sourceUrl = recreateDisposableDatabase(sourceName);
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: sourceUrl },
      stdio: 'inherit',
    });
    execFileSync(
      'psql',
      [
        sourceUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `INSERT INTO "User" (id, username, password, email, "phoneNumber", role, "accountStatus", "emailVerifiedAt")
         VALUES ('user-backup', 'backup_user', 'hash', 'backup@example.com', '+12025550199', 'CLIENT', 'ACTIVE', NOW());
         INSERT INTO "Service" (id, name, description, "durationMinutes", price, "updatedAt")
         VALUES ('service-backup', 'Backup service', 'Restore check', 30, 25, NOW());
         INSERT INTO "Appointment" (id, "clientId", "techId", "serviceId", "startAt", "endAt", status)
         VALUES ('appt-backup', 'user-backup', 'user-backup', 'service-backup', '2026-12-20T15:00:00Z', '2026-12-20T15:30:00Z', 'PENDING');
         INSERT INTO "AdminAuditLog" (id, "recordedActorId", "actorUsername", action, "targetType")
         VALUES ('audit-backup', 'user-backup', 'backup_user', 'ACCOUNT_REACTIVATED', 'User');`,
      ],
      { stdio: 'inherit' },
    );

    const directory = mkdtempSync(join(tmpdir(), 'nail-backup-'));
    const dump = join(directory, 'nail.dump');
    let targetUrl = '';
    try {
      execFileSync('bash', ['scripts/postgres-backup.sh', dump], {
        env: { ...process.env, DATABASE_URL: sourceUrl },
        stdio: 'inherit',
      });
      targetUrl = recreateDisposableDatabase(targetName);
      execFileSync(
        'psql',
        [
          targetUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          'DROP SCHEMA nail_test CASCADE',
        ],
        { stdio: 'inherit' },
      );
      execFileSync('bash', ['scripts/postgres-restore.sh', dump], {
        env: { ...process.env, DATABASE_URL: targetUrl },
        stdio: 'inherit',
      });
      const restored = execFileSync(
        'psql',
        [
          targetUrl,
          '-t',
          '-A',
          '-c',
          `SELECT (SELECT count(*) FROM "Appointment" WHERE id = 'appt-backup')::text
            || '|' || (SELECT action FROM "AdminAuditLog" WHERE id = 'audit-backup')`,
        ],
        { encoding: 'utf8' },
      ).trim();
      expect(restored).toBe('1|ACCOUNT_REACTIVATED');
    } finally {
      rmSync(directory, { recursive: true, force: true });
      if (targetUrl) {
        execFileSync(
          'psql',
          [
            targetUrl,
            '-v',
            'ON_ERROR_STOP=1',
            '-c',
            'CREATE SCHEMA IF NOT EXISTS nail_test; CREATE TABLE IF NOT EXISTS nail_test.marker (id integer PRIMARY KEY); INSERT INTO nail_test.marker (id) VALUES (1) ON CONFLICT DO NOTHING',
          ],
          { stdio: 'inherit' },
        );
      }
    }
  });
});
