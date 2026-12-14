// How the adapter recognizes Forge SQL errors. Errors arrive in different shapes:
// - @forge/sql 4.0.12 throws ForgeSQLAPIError { code: 'SQL_EXECUTION_ERROR', message, context }, and whatever the service
//   sends besides code and message (for example `debug`) ends up inside `context`.
// - The Forge tutorial shows `error.debug.code === 'ER_DUP_ENTRY'` (the shape of earlier versions of the package).
// - mysql2, in the local tests, throws { code: 'ER_DUP_ENTRY', errno: 1062 }.
import { describe, expect, it } from 'vitest';
import { isDuplicateKey, isMissingTable, isRetryable } from '../../src/adapters/forge/sqlErrors';

const forgeError = (debug: Record<string, unknown>, message = 'SQL error') =>
  Object.assign(new Error(message), { code: 'SQL_EXECUTION_ERROR', context: { debug } });

describe('isDuplicateKey', () => {
  it('reads the MySQL code inside context.debug (the shape of @forge/sql 4.0.12)', () => {
    expect(isDuplicateKey(forgeError({ code: 'ER_DUP_ENTRY', errno: 1062 }))).toBe(true);
  });
  it('reads the code at top-level debug (the shape in the Forge tutorial)', () => {
    expect(isDuplicateKey(Object.assign(new Error('x'), { code: 'SQL_EXECUTION_ERROR', debug: { code: 'ER_DUP_ENTRY' } }))).toBe(true);
  });
  it('reads a mysql2 error', () => {
    expect(isDuplicateKey(Object.assign(new Error("Duplicate entry 'a' for key 't.PRIMARY'"), { code: 'ER_DUP_ENTRY', errno: 1062 }))).toBe(true);
  });
  it('falls back to the TiDB and MySQL message when no code came', () => {
    expect(isDuplicateKey(new Error("Duplicate entry 'PW-1-1' for key 'ledger.uq_ledger_epic_n'"))).toBe(true);
  });
  it('is false for other errors and for non errors', () => {
    expect(isDuplicateKey(forgeError({ code: 'ER_NO_SUCH_TABLE', errno: 1146 }))).toBe(false);
    expect(isDuplicateKey(new Error('timeout'))).toBe(false);
    expect(isDuplicateKey(null)).toBe(false);
    expect(isDuplicateKey('Duplicate entry')).toBe(false);
  });
});

describe('isMissingTable', () => {
  it('recognises a table that does not exist yet, in every shape', () => {
    expect(isMissingTable(forgeError({ code: 'ER_NO_SUCH_TABLE', errno: 1146 }))).toBe(true);
    expect(isMissingTable(Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE', errno: 1146 }))).toBe(true);
    expect(isMissingTable(new Error("Table 'app.ledger' doesn't exist"))).toBe(true);
    expect(isMissingTable(new Error('Duplicate entry'))).toBe(false);
  });
});

describe('isRetryable', () => {
  it('retries a deadlock, a lock wait timeout and a TiDB write conflict: the statement did not apply', () => {
    expect(isRetryable(forgeError({ code: 'ER_LOCK_DEADLOCK', errno: 1213 }))).toBe(true);
    expect(isRetryable(Object.assign(new Error('x'), { code: 'ER_LOCK_WAIT_TIMEOUT', errno: 1205 }))).toBe(true);
    expect(isRetryable(forgeError({ errno: 9007 }, 'Write conflict, txnStartTS=1, conflictStartTS=2'))).toBe(true);
    expect(isRetryable(new Error('[kv:9007]Write conflict, txnStartTS=1'))).toBe(true);
  });
  it('an explicit timeout code wins over a message that looks retryable', () => {
    expect(isRetryable(Object.assign(new Error('Lock wait timeout exceeded; try restarting transaction'), { code: 'QUERY_TIMED_OUT' }))).toBe(false);
    expect(isRetryable(Object.assign(new Error('Write conflict'), { code: 'QUERY_TIMED_OUT', context: { debug: { errno: 1205 } } }))).toBe(false);
    expect(isRetryable(Object.assign(new Error('Deadlock found'), { code: 'ETIMEDOUT' }))).toBe(false);
    expect(isRetryable(forgeError({ code: 'ER_QUERY_TIMEOUT', errno: 3024 }, 'Lock wait timeout'))).toBe(false);
  });
  it('never retries a timeout: the statement may have applied', () => {
    expect(isRetryable(Object.assign(new Error('Query timed out'), { code: 'QUERY_TIMED_OUT' }))).toBe(false);
    expect(isRetryable(forgeError({ code: 'ER_DUP_ENTRY', errno: 1062 }))).toBe(false);
    expect(isRetryable(undefined)).toBe(false);
  });
});
