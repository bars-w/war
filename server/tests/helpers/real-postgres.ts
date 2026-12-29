/**
 * Opt-in helper for tests against a real PostgreSQL server.
 *
 * Set REAL_POSTGRES_DATABASE_URL to a disposable test database (name ending
 * in `_test`, or additionally set REAL_POSTGRES_ALLOW_RESET=1). The suite
 * resets the public schema and re-applies the real server/migrations/*.sql;
 * never point it at a database whose data you need.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Pool } from 'pg';

export function realPostgresDatabaseUrl(): string | null {
  const raw = process.env.REAL_POSTGRES_DATABASE_URL;
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  return value.length > 0 ? value : null;
}

export const REAL_POSTGRES_DATABASE_URL = realPostgresDatabaseUrl();

export function createRealPgPool(connectionString: string, max = 12): Pool {
  return new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 5000,
    allowExitOnIdle: true,
  });
}

export function migrationFilePaths(): string[] {
  const directory = new URL('../../migrations/', import.meta.url);
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => fileURLToPath(new URL(name, directory)));
}

function migrationSql(filePath: string): string {
  return readFileSync(filePath, 'utf8');
}

function assertDisposableDatabase(databaseName: string): void {
  if (process.env.REAL_POSTGRES_ALLOW_RESET === '1') return;
  if (!databaseName.endsWith('_test')) {
    throw new Error(
      `real-postgres tests reset schema public; refusing database "${databaseName}" without _test suffix or REAL_POSTGRES_ALLOW_RESET=1`,
    );
  }
}

export async function resetAndApplyRealMigrations(pool: Pool): Promise<{
  readonly version: string;
  readonly database: string;
  readonly files: readonly string[];
}> {
  const client = await pool.connect();
  try {
    const info = await client.query<{ version: string; database: string }>(
      "SELECT current_setting('server_version') AS version, current_database() AS database",
    );
    const row = info.rows[0];
    if (row === undefined) throw new Error('could not read PostgreSQL version/database');
    assertDisposableDatabase(row.database);
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    const files = migrationFilePaths();
    for (const file of files) {
      await client.query(migrationSql(file));
    }
    return { version: row.version, database: row.database, files: files.map((file) => basename(file)) };
  } finally {
    client.release();
  }
}

export async function reapplyRealMigrations(pool: Pool): Promise<readonly string[]> {
  const client = await pool.connect();
  try {
    const files = migrationFilePaths();
    for (const file of files) {
      await client.query(migrationSql(file));
    }
    return files.map((file) => basename(file));
  } finally {
    client.release();
  }
}

export async function realPgTableNames(pool: Pool): Promise<readonly string[]> {
  const result = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  return result.rows.map((row) => row.tablename);
}
