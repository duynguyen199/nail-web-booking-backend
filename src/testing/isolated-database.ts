import { execFileSync } from 'child_process';

const DISPOSABLE_NAME = /^nail_test_[a-z0-9_]+$/;
const PROTECTED_NAMES = new Set(['postgres', 'template0', 'template1']);
const DEFAULT_MAINTENANCE =
  'postgresql://postgres:postgres@127.0.0.1:5432/postgres';

export function maintenanceUrl(
  connectionString = process.env.DATABASE_URL,
): string {
  if (!connectionString) return DEFAULT_MAINTENANCE;
  const url = new URL(connectionString);
  url.pathname = '/postgres';
  return url.toString();
}

export function configuredDatabaseName(
  connectionString = process.env.DATABASE_URL,
): string | null {
  if (!connectionString) return null;
  const name = decodeURIComponent(
    new URL(connectionString).pathname.replace(/^\//, ''),
  );
  return name.length > 0 ? name : null;
}

export function assertDisposableDatabaseName(name: string): void {
  const configured = configuredDatabaseName();
  if (
    !DISPOSABLE_NAME.test(name) ||
    PROTECTED_NAMES.has(name) ||
    name === configured
  ) {
    throw new Error(
      `Refusing to drop database "${name}". Tests may only replace nail_test_* databases they created, never an existing development or production database.`,
    );
  }
}

function psql(connectionString: string, sql: string): string {
  return execFileSync(
    'psql',
    [connectionString, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql],
    { encoding: 'utf8' },
  ).trim();
}

function quotedName(name: string): string {
  assertDisposableDatabaseName(name);
  return `"${name}"`;
}

function databaseExists(adminUrl: string, name: string): boolean {
  assertDisposableDatabaseName(name);
  return (
    psql(adminUrl, `SELECT 1 FROM pg_database WHERE datname = '${name}'`) ===
    '1'
  );
}

export function disposableDatabaseUrl(name: string): string {
  assertDisposableDatabaseName(name);
  const url = new URL(maintenanceUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

function hasTestMarker(name: string): boolean {
  return (
    psql(
      disposableDatabaseUrl(name),
      `SELECT to_regclass('nail_test.marker') IS NOT NULL`,
    ) === 't'
  );
}

function dropOwnedDatabase(name: string): void {
  assertDisposableDatabaseName(name);
  const adminUrl = maintenanceUrl();
  if (!databaseExists(adminUrl, name)) return;
  if (!hasTestMarker(name)) {
    throw new Error(
      `Refusing to drop existing database "${name}" because this suite did not create it.`,
    );
  }
  psql(
    adminUrl,
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`,
  );
  psql(adminUrl, `DROP DATABASE ${quotedName(name)}`);
}

export function recreateDisposableDatabase(name: string): string {
  assertDisposableDatabaseName(name);
  const adminUrl = maintenanceUrl();
  if (databaseExists(adminUrl, name)) {
    dropOwnedDatabase(name);
  }
  psql(adminUrl, `CREATE DATABASE ${quotedName(name)}`);
  const url = disposableDatabaseUrl(name);
  psql(url, 'CREATE SCHEMA nail_test');
  psql(url, 'CREATE TABLE nail_test.marker (id integer PRIMARY KEY)');
  psql(url, 'INSERT INTO nail_test.marker (id) VALUES (1)');
  return url;
}

export function dropDisposableDatabase(name: string): void {
  dropOwnedDatabase(name);
}
