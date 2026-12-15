import { execFileSync } from 'child_process';
import {
  assertDisposableDatabaseName,
  maintenanceUrl,
  recreateDisposableDatabase,
} from './isolated-database';

describe('disposable test databases', () => {
  const originalUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalUrl;
    }
  });

  it.each([
    'postgres',
    'template0',
    'template1',
    'nail_booking',
    'nail_booking_dev',
    'production',
    'dev',
    'nail_test_',
    'Nail_test_app',
  ])('refuses to drop %s', (name) => {
    expect(() => assertDisposableDatabaseName(name)).toThrow(
      /Refusing to drop/,
    );
  });

  it('refuses to drop the database named by DATABASE_URL', () => {
    process.env.DATABASE_URL =
      'postgresql://postgres:postgres@127.0.0.1:5432/nail_test_suite';
    expect(() => assertDisposableDatabaseName('nail_test_suite')).toThrow(
      /Refusing to drop/,
    );
  });

  it('leaves an existing unmarked database in place', () => {
    const name = `nail_test_probe_${process.pid}`;
    const adminUrl = maintenanceUrl(
      'postgresql://postgres:postgres@127.0.0.1:5432/postgres',
    );
    execFileSync(
      'psql',
      [adminUrl, '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE "${name}"`],
      { encoding: 'utf8' },
    );

    try {
      expect(() => recreateDisposableDatabase(name)).toThrow(
        /this suite did not create it/,
      );
      const stillThere = execFileSync(
        'psql',
        [
          adminUrl,
          '-t',
          '-A',
          '-c',
          `SELECT 1 FROM pg_database WHERE datname = '${name}'`,
        ],
        { encoding: 'utf8' },
      ).trim();
      expect(stillThere).toBe('1');
    } finally {
      execFileSync(
        'psql',
        [
          adminUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
        ],
        { encoding: 'utf8' },
      );
      execFileSync(
        'psql',
        [
          adminUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `DROP DATABASE IF EXISTS "${name}"`,
        ],
        { encoding: 'utf8' },
      );
    }
  });
});
