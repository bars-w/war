/**
 * Test-only PostgreSQL emulation on top of pg-mem.
 *
 * pg-mem executes the real migration DDL, constraints and our SQL statements,
 * but its `pg` adapter does not keep a transaction open between separate
 * `query()` calls and parses `FOR UPDATE` as a no-op. This harness adds a
 * single-process snapshot transaction on top of pg-mem:
 *   - BEGIN takes an exclusive mutex and records `db.backup()`;
 *   - COMMIT keeps the changes and releases the mutex;
 *   - ROLLBACK restores the backup and releases the mutex;
 *   - release() with an open transaction restores it and counts a leak.
 *
 * Transactions are therefore serializable as a whole (coarser than real
 * PostgreSQL row locks) and this is NOT a real PostgreSQL server. It exists to
 * exercise repository control flow, SQL shape and rollback/duplicate behavior
 * deterministically in CI without Docker.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { newDb, type IBackup, type IMemoryDb } from 'pg-mem';
import type { QueryResultRow } from 'pg';

import type { PgPool, PgQueryResult, PgTransactionalClient } from '../../src/postgres-rating-repository';

type RawPgResult = { rows: Record<string, unknown>[]; rowCount: number | null };
interface RawPgClient {
  query(text: string, values?: unknown[]): Promise<RawPgResult>;
  release(): void;
}
interface RawPgPool {
  query(text: string, values?: unknown[]): Promise<RawPgResult>;
  connect(): Promise<RawPgClient>;
  end(): Promise<void>;
}
interface PgMemAdapters {
  createPg(): { Pool: new () => RawPgPool };
}

export interface QueryLogEntry {
  readonly scope: 'client' | 'pool' | 'raw';
  readonly text: string;
  readonly values: readonly unknown[];
}

export interface TransactionStats {
  commits: number;
  rollbacks: number;
  leakedTransactions: number;
}

export interface TransactionalPgMem {
  readonly db: IMemoryDb;
  readonly migrationSql: string;
  /** Instrumented pool with snapshot transactions; pass this to the repository. */
  readonly pool: PgPool;
  readonly log: QueryLogEntry[];
  readonly stats: TransactionStats;
  /** Autocommit query against the emulated database for fixtures and assertions. */
  rawQuery<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<PgQueryResult<Row>>;
  end(): Promise<void>;
}

/** All SQL migrations in lexical filename order; the rating schema (0001) is applied before accounts (0002). */
export function loadMigrationsSql(): string {
  const migrationsDirectory = new URL('../../migrations/', import.meta.url);
  return readdirSync(migrationsDirectory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(new URL(name, migrationsDirectory), 'utf8'))
    .join('\n');
}

class Mutex {
  private tail: Promise<void> = Promise.resolve();

  acquire(): Promise<() => void> {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.tail;
    this.tail = previous.then(() => gate);
    return previous.then(() => release);
  }
}

function firstKeyword(sql: string): string {
  return (sql.trim().split(/\s+/)[0] ?? '').toUpperCase();
}

export function createTransactionalPgMem(): TransactionalPgMem {
  const db = newDb();
  const migrationSql = loadMigrationsSql();
  db.public.none(migrationSql);
  const adapters = db.adapters as unknown as PgMemAdapters;
  const base = new (adapters.createPg().Pool)();
  const mutex = new Mutex();
  const log: QueryLogEntry[] = [];
  const stats: TransactionStats = { commits: 0, rollbacks: 0, leakedTransactions: 0 };

  const toResult = <Row extends QueryResultRow>(result: RawPgResult): PgQueryResult<Row> => ({
    rows: result.rows as unknown as Row[],
    rowCount: result.rowCount,
  });

  function createClient(): PgTransactionalClient {
    let inTransaction = false;
    let backup: IBackup | null = null;
    let releaseMutex: (() => void) | null = null;

    const releaseLock = (): void => {
      const release = releaseMutex;
      releaseMutex = null;
      if (release !== null) release();
    };

    const finish = (): void => {
      backup = null;
      inTransaction = false;
      releaseLock();
    };

    const undo = (): void => {
      const snapshot = backup;
      backup = null;
      inTransaction = false;
      if (snapshot !== null) snapshot.restore();
      releaseLock();
    };

    return {
      async query<Row extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: unknown[],
      ): Promise<PgQueryResult<Row>> {
        log.push({ scope: 'client', text, values: values === undefined ? [] : [...values] });
        const keyword = firstKeyword(text);
        if (keyword === 'BEGIN') {
          if (inTransaction) throw new Error('Nested transactions are not emulated by the test harness');
          const release = await mutex.acquire();
          releaseMutex = release;
          backup = db.backup();
          inTransaction = true;
          try {
            return toResult<Row>(await base.query(text, values));
          } catch (error) {
            undo();
            throw error;
          }
        }
        if (keyword === 'COMMIT') {
          if (!inTransaction) throw new Error('COMMIT outside a transaction in the test harness');
          try {
            const result = toResult<Row>(await base.query(text, values));
            stats.commits += 1;
            return result;
          } catch (error) {
            undo();
            throw error;
          } finally {
            if (inTransaction) finish();
          }
        }
        if (keyword === 'ROLLBACK') {
          if (!inTransaction) return toResult<Row>(await base.query(text, values));
          undo();
          stats.rollbacks += 1;
          return { rows: [], rowCount: 0 };
        }
        return toResult<Row>(await base.query(text, values));
      },
      release(): void {
        if (!inTransaction && releaseMutex === null) return;
        if (inTransaction) stats.leakedTransactions += 1;
        undo();
      },
    };
  }

  const pool: PgPool = {
    async query<Row extends QueryResultRow = QueryResultRow>(
      text: string,
      values?: unknown[],
    ): Promise<PgQueryResult<Row>> {
      log.push({ scope: 'pool', text, values: values === undefined ? [] : [...values] });
      const release = await mutex.acquire();
      try {
        return toResult<Row>(await base.query(text, values));
      } finally {
        release();
      }
    },
    connect(): Promise<PgTransactionalClient> {
      return Promise.resolve(createClient());
    },
  };

  return {
    db,
    migrationSql,
    pool,
    log,
    stats,
    async rawQuery<Row extends QueryResultRow = QueryResultRow>(
      text: string,
      values?: unknown[],
    ): Promise<PgQueryResult<Row>> {
      log.push({ scope: 'raw', text, values: values === undefined ? [] : [...values] });
      return toResult<Row>(await base.query(text, values));
    },
    async end(): Promise<void> {
      await base.end();
    },
  };
}

export interface QueryCall {
  readonly scope: 'pool' | 'client';
  readonly text: string;
  readonly values: readonly unknown[];
}

export type QueryDecision =
  | { readonly kind: 'pass' }
  | {
      readonly kind: 'respond';
      readonly rows: readonly Record<string, unknown>[];
      readonly rowCount?: number | null;
    }
  | { readonly kind: 'fail'; readonly error: Error };

export type QueryInterceptor = (call: QueryCall) => QueryDecision | undefined;

/**
 * Wraps a pool/client pair and lets a test force a race window or an I/O error
 * without changing production code. Returning undefined passes the query
 * through untouched.
 */
export function interceptPool(base: PgPool, intercept: QueryInterceptor): PgPool {
  const decide = (
    call: QueryCall,
  ):
    | { readonly kind: 'pass' }
    | { readonly kind: 'result'; readonly result: PgQueryResult<never> }
    | { readonly kind: 'fail'; readonly error: Error } => {
    const decision = intercept(call);
    if (decision === undefined || decision.kind === 'pass') return { kind: 'pass' };
    if (decision.kind === 'fail') return { kind: 'fail', error: decision.error };
    return {
      kind: 'result',
      result: {
        rows: decision.rows as never[],
        rowCount: decision.rowCount ?? decision.rows.length,
      },
    };
  };

  return {
    async query<Row extends QueryResultRow = QueryResultRow>(
      text: string,
      values?: unknown[],
    ): Promise<PgQueryResult<Row>> {
      const decision = decide({ scope: 'pool', text, values: values ?? [] });
      if (decision.kind === 'fail') throw decision.error;
      if (decision.kind === 'result') return decision.result;
      return base.query<Row>(text, values);
    },
    async connect(): Promise<PgTransactionalClient> {
      const client = await base.connect();
      return {
        async query<Row extends QueryResultRow = QueryResultRow>(
          text: string,
          values?: unknown[],
        ): Promise<PgQueryResult<Row>> {
          const decision = decide({ scope: 'client', text, values: values ?? [] });
          if (decision.kind === 'fail') throw decision.error;
          if (decision.kind === 'result') return decision.result;
          return client.query<Row>(text, values);
        },
        release(): void {
          client.release();
        },
      };
    },
  };
}
