// Stand-in for `@forge/sql` over a local MySQL 8, for tests only. It mimics what the Forge SQL service does:
// - `sql.prepare(q).bindParams(...).execute()` returns `{ rows }`: an array of rows on a SELECT and an
//   UpdateQueryResponse on an INSERT, UPDATE or DELETE.
// - Everything goes through JSON, as in Forge: the parameters and the rows. BIGINT and DECIMAL (COUNT, SUM) come back as text,
//   DATETIME as text, TINYINT as a number.
// - A single statement per call and no SET (except `SET @var`), PREPARE or USE (Forge SQL policy).
// - Errors arrive as ForgeSQLAPIError, with the MySQL code in `context.debug`, the shape @forge/sql 4.0.12 leaves.
// - `migrationRunner` is the real MigrationRunner of @forge/sql, over this client.
// It also rejects a boolean or undefined parameter: it is unknown how Forge binds them, so the adapter does not use them.
//
// Usage: `vi.mock('@forge/sql', () => import('./forgeSqlOverMysql'))` and, before each group, `await useFreshDatabase()`.
import { connect } from 'node:net';
import mysql from 'mysql2/promise';
import { ForgeSQLAPIError } from '@forge/sql/out/errors';
import { MigrationRunner } from '@forge/sql/out/migration';
import type { Result, UpdateQueryResponse } from '@forge/sql';

export const MYSQL = {
  host: process.env.FORGE_SQL_TEST_HOST ?? '127.0.0.1',
  port: Number(process.env.FORGE_SQL_TEST_PORT ?? 33306),
  user: process.env.FORGE_SQL_TEST_USER ?? 'root',
  password: process.env.FORGE_SQL_TEST_PASSWORD ?? 'test',
  // Local, throwaway container without TLS: the public key the server sends is accepted
  allowPublicKeyRetrieval: true,
};

/** True if a MySQL is listening on the test port. Used to skip the tests where there is none */
export function mysqlIsUp(timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: MYSQL.host, port: MYSQL.port });
    const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export interface Stats { statements: number; byKind: Record<string, number> }

interface Instance { pool: mysql.Pool; database: string; stats: Stats }
let current: Instance | null = null;
const opened: Instance[] = [];

/**
 * Creates a new database (`forge_test_<time>_<random>`) and makes it the one `sql` and `migrationRunner` use.
 * foundRows: with true (the mysql2 default) an UPDATE counts the rows that match the WHERE; with false,
 * the ones it changed. Forge does not say which one it uses: the adapter must work with both.
 * It drops no database: the test container is throwaway.
 */
export async function useFreshDatabase(o: { foundRows?: boolean } = {}): Promise<{ database: string; stats: Stats }> {
  const database = `forge_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const admin = await mysql.createConnection({ ...MYSQL });
  try {
    await admin.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  } finally {
    await admin.end();
  }
  const pool = mysql.createPool({
    ...MYSQL, database, connectionLimit: 8, multipleStatements: false,
    supportBigNumbers: true, bigNumberStrings: true, dateStrings: true, decimalNumbers: false,
    flags: o.foundRows === false ? ['-FOUND_ROWS'] : ['FOUND_ROWS'],
  });
  const inst: Instance = { pool, database, stats: { statements: 0, byKind: {} } };
  opened.push(inst);
  current = inst;
  return { database, stats: inst.stats };
}

/** Closes the connections of every open database (drops nothing) */
export async function closeAll(): Promise<void> {
  await Promise.all(opened.splice(0).map((i) => i.pool.end()));
  current = null;
}

/** Runs a query directly against the test database, bypassing the stand-in (to set up or inspect data) */
export async function rawQuery(q: string, params: unknown[] = []): Promise<unknown> {
  const [rows] = await need().pool.query(q, params);
  return rows;
}

function need(): Instance {
  if (current === null) throw new Error('forgeSqlOverMysql: call useFreshDatabase() first');
  return current;
}

function policy(query: string): void {
  const q = query.trim().replace(/;\s*$/, '');
  if (q.includes(';')) throw forgeError(400, 'SQL_POLICY_VIOLATION', 'Each call must contain only one statement');
  if (/^SET\s+(?!@)/i.test(q)) throw forgeError(400, 'SQL_POLICY_VIOLATION', 'Only SET @var is permitted');
  if (/^(PREPARE|EXECUTE|DEALLOCATE|USE)\b/i.test(q)) throw forgeError(400, 'SQL_POLICY_VIOLATION', 'Statement not permitted');
}

function forgeError(status: number, code: string, message: string, extra: Record<string, unknown> = {}): ForgeSQLAPIError {
  return new ForgeSQLAPIError({ status, statusText: 'Bad Request', traceId: null }, { code, message, ...extra });
}

function checkParams(params: unknown[]): unknown[] {
  params.forEach((p, i) => {
    const ok = p === null || typeof p === 'string' || (typeof p === 'number' && Number.isFinite(p));
    if (!ok) throw forgeError(400, 'INVALID_SQL_QUERY', `parameter ${i + 1} is ${typeof p}: pass only strings, finite numbers or null`);
  });
  return JSON.parse(JSON.stringify(params)) as unknown[];
}

async function run<T>(query: string, params: unknown[]): Promise<Result<T>> {
  const inst = need();
  policy(query);
  const bound = checkParams(params);
  inst.stats.statements++;
  const kind = query.trim().split(/\s+/)[0]!.toUpperCase();
  inst.stats.byKind[kind] = (inst.stats.byKind[kind] ?? 0) + 1;
  try {
    const [out] = bound.length > 0 ? await inst.pool.execute(query, bound as never) : await inst.pool.query(query);
    if (Array.isArray(out)) return { rows: JSON.parse(JSON.stringify(out)) } as Result<T>;
    const h = out as mysql.ResultSetHeader;
    const rows: UpdateQueryResponse = {
      affectedRows: h.affectedRows, fieldCount: h.fieldCount, info: h.info, insertId: h.insertId,
      serverStatus: h.serverStatus ?? 0, warningStatus: h.warningStatus,
    };
    return { rows } as unknown as Result<T>;
  } catch (e) {
    const m = e as { message?: string; code?: string; errno?: number; sqlState?: string; sqlMessage?: string };
    if (typeof m.errno !== 'number') throw e;
    throw forgeError(400, 'SQL_EXECUTION_ERROR', m.message ?? 'SQL error', {
      debug: { code: m.code, errno: m.errno, sqlState: m.sqlState, sqlMessage: m.sqlMessage },
    });
  }
}

class Statement<T> {
  private params: unknown[] = [];
  constructor(private readonly query: string) {}
  bindParams(...args: unknown[]): this { this.params = args; return this; }
  execute(): Promise<Result<T>> { return run<T>(this.query, this.params); }
}

/** The same calls as the @forge/sql SqlClient the adapter uses */
export const sql = {
  prepare<T>(query: string): Statement<T> { return new Statement<T>(query); },
  executeRaw<T>(query: string): Promise<Result<T>> { return run<T>(query, []); },
  executeDDL<T>(query: string): Promise<Result<T>> { return run<T>(query, []); },
};

export const migrationRunner = new MigrationRunner(sql as never);
export const errorCodes = {
  UNKNOWN_ERROR: 'UNKNOWN_ERROR', SQL_EXECUTION_ERROR: 'SQL_EXECUTION_ERROR', INVALID_SQL_QUERY: 'INVALID_SQL_QUERY',
  QUERY_TIMED_OUT: 'QUERY_TIMED_OUT', APP_NOT_ENABLED: 'APP_NOT_ENABLED',
} as const;
export default sql;
