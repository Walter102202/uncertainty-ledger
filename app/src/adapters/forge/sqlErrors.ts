// How to recognize Forge SQL errors.
// @forge/sql 4.0.12 throws ForgeSQLAPIError { code: 'SQL_EXECUTION_ERROR', message, context }: what the service sends
// besides code and message (for example `debug`, with the MySQL code) ends up inside `context`. The Forge tutorial
// reads it in `error.debug`. mysql2 (local tests) puts the code at the top. All three shapes are checked and, last, the text.

interface SqlErrorInfo { code: string | null; errno: number | null; message: string; codes: string[]; errnos: number[] }

const asRecord = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : null);

function info(e: unknown): SqlErrorInfo | null {
  const top = asRecord(e);
  if (top === null) return null;
  const debug = asRecord(asRecord(top.context)?.debug) ?? asRecord(top.debug);
  const pick = (k: string): unknown => debug?.[k] ?? top[k];
  const rawCode = pick('code');
  const rawErrno = pick('errno');
  const code = typeof rawCode === 'string' && rawCode.startsWith('ER_') ? rawCode : null;
  const errno = typeof rawErrno === 'number' ? rawErrno : typeof rawErrno === 'string' && /^\d+$/.test(rawErrno) ? Number(rawErrno) : null;
  const message = [top.message, debug?.message, debug?.sqlMessage].filter((m) => typeof m === 'string').join(' | ');
  // Every code it carries, from the top and from debug (Forge's QUERY_TIMED_OUT comes at the top, MySQL's in debug)
  const codes = [top.code, debug?.code].filter((c): c is string => typeof c === 'string');
  const errnos = [top.errno, debug?.errno].map((n) => (typeof n === 'string' && /^\d+$/.test(n) ? Number(n) : n)).filter((n): n is number => typeof n === 'number');
  return { code, errno, message, codes, errnos };
}

/** Timeout codes: the statement may have been applied */
const TIMEOUT_CODES = new Set(['QUERY_TIMED_OUT', 'ETIMEDOUT', 'PROTOCOL_SEQUENCE_TIMEOUT', 'ER_QUERY_TIMEOUT', 'ER_QUERY_INTERRUPTED']);
const TIMEOUT_ERRNOS = new Set([3024, 1317]);

/** The statement hit a primary or unique key */
export function isDuplicateKey(e: unknown): boolean {
  const i = info(e);
  return i !== null && (i.code === 'ER_DUP_ENTRY' || i.errno === 1062 || /Duplicate entry/i.test(i.message));
}

/** The table does not exist yet: the migrations have not run on this installation */
export function isMissingTable(e: unknown): boolean {
  const i = info(e);
  return i !== null && (i.code === 'ER_NO_SUCH_TABLE' || i.errno === 1146 || /Table '[^']*' doesn't exist/i.test(i.message));
}

/**
 * The statement was not applied and can be repeated as is: deadlock, lock wait timeout or TiDB write
 * conflict. A timeout never counts, even if the message looks retryable: a timeout code
 * wins over the text, because the statement may have been applied.
 */
export function isRetryable(e: unknown): boolean {
  const i = info(e);
  if (i === null) return false;
  if (i.codes.some((c) => TIMEOUT_CODES.has(c)) || i.errnos.some((n) => TIMEOUT_ERRNOS.has(n)) || /\btimed out\b/i.test(i.message)) return false;
  return i.code === 'ER_LOCK_DEADLOCK' || i.code === 'ER_LOCK_WAIT_TIMEOUT'
    || i.errno === 1213 || i.errno === 1205 || i.errno === 9007
    || /Write conflict|Deadlock found|Lock wait timeout/i.test(i.message);
}
