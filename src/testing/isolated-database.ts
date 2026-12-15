import { execFileSync } from 'child_process';

const DISPOSABLE_NAME = /^nail_test_[a-z0-9_]+$/;
const PROTECTED = new Set(['postgres', 'template0', 'template1']);

export function maintenanceUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw =
    env.DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:5432/postgres';
  const url = new URL(raw);
  url.pathname = '/postgres';
  return url.toString();
}

export function configuredDatabaseName(
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!env.DATABASE_URL) {
    return 'postgres';
  }
  const name = new URL(env.DATABASE_URL).pathname.replace(/^\//, '');
  return name.split('?')[0] || 'postgres';
}

export function assertDisposableDatabaseName(name: string): void {
  if (
    !DISPOSABLE_NAME.test(name) ||
    PROTECTED.has(name) ||
    name === configuredDatabaseName()
  ) {
    throw new Error(
      `Refusing to drop database "${name}". Tests may only replace nail_test_* databases they created, never an existing development or production database.`,
    );
  }
}

export function disposableDatabaseUrl(name: string): string {
  assertDisposableDatabaseName(name);
  const url = new URL(maintenanceUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

function psql(databaseUrl: string, sql: string): string {
  return execFileSync(
    'psql',
    [databaseUrl, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
    { encoding: 'utf8' },
  );
}

function hasTestMarker(databaseUrl: string): boolean {
  const marker = psql(databaseUrl, `SELECT to_regclass('nail_test.marker')`);
  return marker.trim() === 'nail_test.marker';
}

export function recreateDisposableDatabase(name: string): string {
  assertDisposableDatabaseName(name);
  const admin = maintenanceUrl();
  const exists =
    psql(
      admin,
      `SELECT 1 FROM pg_database WHERE datname = '${name}'`,
    ).trim() === '1';
  if (exists) {
    const existingUrl = disposableDatabaseUrl(name);
    if (!hasTestMarker(existingUrl)) {
      throw new Error(
        `Refusing to drop existing database "${name}" because this suite did not create it.`,
      );
    }
    psql(
      admin,
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
    );
    execFileSync(
      'psql',
      [admin, '-v', 'ON_ERROR_STOP=1', '-c', `DROP DATABASE "${name}"`],
      { encoding: 'utf8' },
    );
  }
  execFileSync(
    'psql',
    [admin, '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE "${name}"`],
    { encoding: 'utf8' },
  );
  const databaseUrl = disposableDatabaseUrl(name);
  psql(
    databaseUrl,
    'CREATE SCHEMA nail_test; CREATE TABLE nail_test.marker (id integer PRIMARY KEY); INSERT INTO nail_test.marker (id) VALUES (1);',
  );
  return databaseUrl;
}

export function dropDisposableDatabase(name: string): void {
  assertDisposableDatabaseName(name);
  const admin = maintenanceUrl();
  const exists =
    psql(
      admin,
      `SELECT 1 FROM pg_database WHERE datname = '${name}'`,
    ).trim() === '1';
  if (!exists) {
    return;
  }
  const databaseUrl = disposableDatabaseUrl(name);
  if (!hasTestMarker(databaseUrl)) {
    throw new Error(
      `Refusing to drop existing database "${name}" because this suite did not create it.`,
    );
  }
  psql(
    admin,
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
  );
  execFileSync(
    'psql',
    [admin, '-v', 'ON_ERROR_STOP=1', '-c', `DROP DATABASE "${name}"`],
    { encoding: 'utf8' },
  );
}
