// StorePort over Forge SQL. The semantics of each method are in src/ports.ts and in the in-memory fake
// (test/fakes/store.ts), which is the reference; the checks in src/selftest/storeChecks.ts must pass here too.
//
// Forge SQL does not document transactions and accepts one statement per call. So:
// - What the port asks to do "in a single statement" is a conditional UPDATE, an INSERT that hits a primary
//   or unique key, or an INSERT ... ON DUPLICATE KEY UPDATE. The number of affected rows is read.
// - "Affected rows" of an UPDATE is only trusted when the row matching the WHERE always changes (for example,
//   locked_at goes from expired to now). That way it does not matter whether the server counts found or changed rows.
// - An INSERT collision is recognized by the duplicate key error (sqlErrors.ts), not by INSERT IGNORE, which would also
//   silently truncate a long value.
// - The adapter assigns the ids: MAX(id) + 1 read in one statement and an INSERT with that id; on a collision, it reads again.
//   They grow in the order they are saved, also on TiDB, where AUTO_INCREMENT only grows within a single server.
// - No statement depends on the order in which the engine evaluates the assignments of a SET.
// - A deadlock or a TiDB write conflict is retried: the statement was not applied. A timeout is not.
//
// Values:
// - Every query uses parameters. The table and column names built in code are constants, and the
//   only number that goes inside the query text is the findLedger LIMIT, validated as an integer.
// - Dates as text, as they arrive. The ones that are compared (lock, pending request) are stored with toISOString,
//   so text order is time order.
// - Forge returns BIGINT and DECIMAL (COUNT, SUM) as text: every number that comes out of the database goes through num().
// - Objects as JSON text (Forge does not recommend its JSON type). SQL NULL is undefined and 'null' is null.
// - A key that does not fit its column throws a clear error instead of being truncated.
// - All text goes through wellFormed() before being saved: a lone UTF-16 surrogate becomes U+FFFD, which is what the
//   database would store anyway. In the ledger it is normalized before computing the hashes, so what is signed is what comes back.
import { createHash } from 'node:crypto';
import { sql } from '@forge/sql';
import type { Result, UpdateQueryResponse } from '@forge/sql';
import type { StorePort } from '../../ports';
import type {
  Component, Diagnostics, EvalReason, Evaluation, FrozenTable, Head, HoursRow, Job, LedgerInput, LedgerKind, LedgerRow,
  LinkedItem, Mode, Rate, Settings, StoredQuestion,
} from '../../core/types';
import { GENESIS, contentHash, rowHash } from '../../core/ledger/chain';
import { LIMITS } from '../../app/evaluateEpic';
import { isDuplicateKey, isRetryable } from './sqlErrors';

export type SqlParam = string | number | null;
type Param = SqlParam;
type Row = Record<string, unknown>;
/** What the adapter uses from `sql` in @forge/sql */
export interface SqlClient { prepare<T>(query: string): { bindParams(...args: SqlParam[]): { execute(): Promise<Result<T>> } } }

const QUEUED_MS = 5 * 60_000;
const LOCK_MS = LIMITS.lockMinutes * 60_000;
/** Attempts of an INSERT that collides because of concurrent writes (MAX + 1, just-created lock) */
const MAX_ATTEMPTS = 12;
/** appendLedger: on a collision, retries up to LEDGER_RETRIES times, with random waits that grow */
// The ledger id is global (highest + 1): two epics writing at once collide and retry. With 5 retries of a few
// milliseconds the self-test (4 checks at once) gave up on MySQL and on Forge SQL (2026-12-09); 12, with random waits
// that grow up to about 400 ms, keep the colliding writers apart
const LEDGER_RETRIES = 12;
const ledgerPause = (attempt: number): Promise<void> => new Promise((r) => setTimeout(r, 10 + Math.random() * 50 * Math.min(attempt, 8)));
const HOURS_PER_INSERT = 200;

const SETTINGS_DEFAULTS: Settings = { fiscalYear: null, entityName: '', ein: '', businessCode: '', activeProjects: [], financeAccountIds: [] };
const SETTING_KEYS = Object.keys(SETTINGS_DEFAULTS) as (keyof Settings)[];

const LEDGER_COLS = 'id, epic, n, issue, kind, body, author_key, author_name, jira_date, source_id, supersedes, captured_at, content_hash, prev_hash, row_hash';
const QUESTION_COLS = 'id, epic, issue, test_key, body, status, outcome, asked_at, asked_of_key, asked_of_name, comment_id';
const JOB_COLS = 'id, kind, job_key, status, data, progress, error_text';
type IdTable = 'evaluation' | 'question' | 'frozen' | 'hours_batch';

export function makeForgeStore(client: SqlClient = sql as unknown as SqlClient): StorePort {
  return new ForgeStore(new Db(client));
}

// ---- values

function num(v: unknown, field: string): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error(`Forge SQL returned a non-number for ${field}: ${String(v)}`);
  return n;
}
const numOrNull = (v: unknown, field: string): number | null => (v === null || v === undefined ? null : num(v, field));
const str = (v: unknown): string => (typeof v === 'string' ? v : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : str(v));
const enc = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));
const dec = (v: unknown): unknown => (v === null || v === undefined ? undefined : JSON.parse(str(v)));

function fit(v: string, max: number, field: string): string {
  if (typeof v !== 'string') throw new TypeError(`${field} must be text`);
  if (v.length > max) throw new Error(`${field} is longer than ${max} characters`);
  return v;
}
function int(v: number, field: string): number {
  if (!Number.isSafeInteger(v)) throw new TypeError(`${field} must be an integer`);
  return v;
}
/** The date in toISOString, minus `minusMs`. This is how dates compared as text are written */
function isoMinus(t: string, minusMs = 0): string {
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) throw new Error(`not a date: ${t}`);
  return new Date(ms - minusMs).toISOString();
}
const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const pause = (attempt: number): Promise<void> => new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * Math.min(attempt, 5)));
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** String.prototype.toWellFormed (Node 20+), with a fallback in case it is missing */
export function wellFormed(s: string): string {
  const native = (s as unknown as { toWellFormed?: () => string }).toWellFormed;
  return typeof native === 'function' ? native.call(s) : s.replace(LONE_SURROGATE, '\uFFFD');
}

// ---- statements

class Db {
  constructor(private readonly client: SqlClient) {}

  private async run<T>(query: string, params: Param[]): Promise<Result<T>> {
    for (let attempt = 1; ; attempt++) {
      try {
        const bound = params.map((p) => (typeof p === 'string' ? wellFormed(p) : p));
        return await this.client.prepare<T>(query).bindParams(...bound).execute();
      } catch (e) {
        if (attempt >= 4 || !isRetryable(e)) throw e;
        await pause(attempt);
      }
    }
  }
  async rows(query: string, params: Param[] = []): Promise<Row[]> {
    const r = await this.run<Row>(query, params);
    if (!Array.isArray(r.rows)) throw new Error('Forge SQL returned no rows for a SELECT');
    return r.rows as Row[];
  }
  async one(query: string, params: Param[] = []): Promise<Row | null> {
    return (await this.rows(query, params))[0] ?? null;
  }
  /** Runs an INSERT, UPDATE or DELETE and returns the affected rows */
  async exec(query: string, params: Param[] = []): Promise<number> {
    const r = await this.run<UpdateQueryResponse>(query, params);
    return num((r.rows as unknown as UpdateQueryResponse).affectedRows, 'affectedRows');
  }
  /** False if the INSERT hit a primary or unique key */
  async tryInsert(query: string, params: Param[]): Promise<boolean> {
    try {
      await this.exec(query, params);
      return true;
    } catch (e) {
      if (isDuplicateKey(e)) return false;
      throw e;
    }
  }
}

// ---- rows

function toLedgerRow(r: Row): LedgerRow {
  return {
    id: num(r.id, 'ledger.id'), epic: str(r.epic), n: num(r.n, 'ledger.n'), issue: str(r.issue), kind: str(r.kind) as LedgerKind,
    text: str(r.body), author: { key: str(r.author_key), name: str(r.author_name) }, jiraDate: strOrNull(r.jira_date),
    sourceId: str(r.source_id), supersedes: numOrNull(r.supersedes, 'ledger.supersedes'), capturedAt: str(r.captured_at),
    contentHash: str(r.content_hash), prevHash: str(r.prev_hash), rowHash: str(r.row_hash),
  };
}
function toComponent(r: Row): Component {
  return { ...(JSON.parse(str(r.data)) as Omit<Component, 'state'>), state: str(r.state) as Component['state'] };
}
function toQuestion(r: Row): StoredQuestion {
  const askedOfKey = strOrNull(r.asked_of_key);
  return {
    id: num(r.id, 'question.id'), epic: str(r.epic), issue: str(r.issue), test: str(r.test_key) as StoredQuestion['test'], text: str(r.body),
    status: str(r.status) as StoredQuestion['status'], outcome: strOrNull(r.outcome) as StoredQuestion['outcome'], askedAt: str(r.asked_at),
    askedOf: askedOfKey === null ? null : { key: askedOfKey, name: strOrNull(r.asked_of_name) ?? '' }, commentId: strOrNull(r.comment_id),
  };
}
function toFrozen(r: Row): FrozenTable {
  return { ...(JSON.parse(str(r.data)) as Omit<FrozenTable, 'id' | 'heads'>), heads: JSON.parse(str(r.heads)) as Record<string, Head>, id: num(r.id, 'frozen.id') };
}
function toJob(r: Row): Job {
  return {
    id: num(r.id, 'job.id'), kind: str(r.kind) as Job['kind'], key: str(r.job_key), status: str(r.status) as Job['status'],
    data: dec(r.data), progress: str(r.progress), error: strOrNull(r.error_text),
  };
}
function newComponent(epic: string): Omit<Component, 'state'> {
  return {
    epic, projectKey: epic.split('-')[0] ?? epic, name: epic, isSample: false, type49d: 'All Others', software49e: null,
    verdict: null, latest: null, inputHash: null, truncated: false,
    claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    lastError: null,
  };
}

class ForgeStore implements StorePort {
  constructor(private readonly db: Db) {}

  /** INSERT with id = MAX(id) + 1; if another writer saved that id at the same time, it reads again */
  private async insertWithNewId(table: IdTable, cols: string[], values: Param[]): Promise<number> {
    const q = `INSERT INTO ${table} (id, ${cols.join(', ')}) VALUES (?${', ?'.repeat(cols.length)})`;
    for (let attempt = 1; ; attempt++) {
      const r = await this.db.one(`SELECT COALESCE(MAX(id), 0) AS max_id FROM ${table}`);
      const id = num(r?.max_id, `${table}.max_id`) + 1;
      if (await this.db.tryInsert(q, [id, ...values])) return id;
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Could not save to ${table}: too many writes at once`);
      await pause(attempt);
    }
  }

  // ---- settings: one row per key, so two concurrent patches on different keys do not overwrite each other
  async getSettings(): Promise<Settings> {
    const out = structuredClone(SETTINGS_DEFAULTS) as unknown as Record<string, unknown>;
    for (const r of await this.db.rows('SELECT setting_name, setting_value FROM setting')) {
      const k = str(r.setting_name);
      if ((SETTING_KEYS as string[]).includes(k)) out[k] = JSON.parse(str(r.setting_value));
    }
    return out as unknown as Settings;
  }
  /** Only the Settings keys; those that come as undefined change nothing */
  async saveSettings(patch: Partial<Settings>): Promise<void> {
    for (const k of SETTING_KEYS) {
      const v = patch[k];
      if (v === undefined) continue;
      const json = JSON.stringify(v);
      await this.db.exec('INSERT INTO setting (setting_name, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = ?', [k, json, json]);
    }
  }

  // ---- projects: state and the pending request in their own columns; the rest of the project as JSON
  async getComponent(epic: string): Promise<Component | null> {
    const r = await this.db.one('SELECT state, data FROM component WHERE epic = ?', [epic]);
    return r === null ? null : toComponent(r);
  }
  async listComponents(mode: Mode): Promise<Component[]> {
    return (await this.db.rows('SELECT state, data FROM component WHERE is_sample = ? ORDER BY epic', [mode === 'sample' ? 1 : 0])).map(toComponent);
  }
  /** Replaces the whole project; does not touch the pending request */
  async upsertComponent(c: Component): Promise<void> {
    const { state, ...rest } = c;
    const data = JSON.stringify(rest);
    const sample = c.isSample ? 1 : 0;
    await this.db.exec(
      'INSERT INTO component (epic, is_sample, state, data) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE is_sample = ?, state = ?, data = ?',
      [fit(c.epic, 100, 'epic'), sample, state, data, sample, state, data]);
  }

  // ---- requests, lock and marks
  /**
   * An UPDATE that only matches if there is no request or it has expired (5 min); queued_prev goes before state in the SET and both
   * read the previous state in any evaluation order. If there is no project, an INSERT; if it collides, someone else created it
   * in between and the UPDATE is repeated once: so it only returns false if there really is a live request.
   */
  async markQueued(epic: string, now: string): Promise<boolean> {
    fit(epic, 100, 'epic');
    const at = isoMinus(now);
    const cutoff = isoMinus(now, QUEUED_MS);
    const update = `UPDATE component SET queued_prev = IF(state IN ('queued', 'evaluating'), queued_prev, state),
         state = IF(state = 'evaluating', state, 'queued'), queued_at = ?
       WHERE epic = ? AND (queued_at IS NULL OR queued_at <= ?)`;
    const changed = await this.db.exec(update, [at, epic, cutoff]);
    if (changed > 0) return true;
    if (await this.db.tryInsert(
      "INSERT INTO component (epic, is_sample, state, data, queued_at, queued_prev) VALUES (?, 0, 'queued', ?, ?, 'idle')",
      [epic, JSON.stringify(newComponent(epic)), at])) return true;
    // Collision: the project appeared between the UPDATE and the INSERT (another markQueued or an upsertComponent). The UPDATE once more
    return (await this.db.exec(update, [at, epic, cutoff])) > 0;
  }
  async clearQueued(epic: string): Promise<void> {
    await this.db.exec(
      `UPDATE component SET state = IF(state = 'queued' AND queued_prev IS NOT NULL, queued_prev, state), queued_at = NULL, queued_prev = NULL
       WHERE epic = ?`, [epic]);
  }
  async stalled(now: string): Promise<string[]> {
    const request = isoMinus(now, QUEUED_MS);
    const rows = await this.db.rows(
      `SELECT x.epic FROM (
         SELECT epic FROM component WHERE queued_at IS NOT NULL AND queued_at <= ?
         UNION SELECT epic FROM epic_lock WHERE dirty = 1
         UNION SELECT epic FROM question WHERE status = 'answered'
         UNION SELECT epic FROM component WHERE state IN ('queued', 'evaluating') AND (queued_at IS NULL OR queued_at <= ?)
       ) x
       WHERE x.epic NOT IN (SELECT epic FROM epic_lock WHERE locked_at IS NOT NULL AND locked_at > ?)
       ORDER BY x.epic`,
      [request, request, isoMinus(now, LOCK_MS)]);
    return rows.map((r) => str(r.epic));
  }
  /**
   * A single statement takes the lock (if it is free or expired, 16 min) and consumes the project's pending request:
   * a two-table UPDATE (epic_lock and, if it exists, component). That way another delivery that sees the lock taken and calls
   * clearQueued no longer finds a previous state to restore. If the epic has no lock row, one is created free
   * (if it collides, someone else created it) and the statement is repeated.
   */
  async tryLockEpic(epic: string, token: string, now: string): Promise<boolean> {
    fit(epic, 100, 'epic');
    fit(token, 255, 'token');
    const take = async (): Promise<boolean> => (await this.db.exec(
      `UPDATE epic_lock l LEFT JOIN component c ON c.epic = l.epic
       SET l.lock_token = ?, l.locked_at = ?, c.queued_at = NULL, c.queued_prev = NULL
       WHERE l.epic = ? AND (l.locked_at IS NULL OR l.locked_at <= ?)`,
      [token, isoMinus(now), epic, isoMinus(now, LOCK_MS)])) > 0;
    if (await take()) return true;
    await this.db.tryInsert('INSERT INTO epic_lock (epic, lock_token, locked_at, dirty) VALUES (?, NULL, NULL, 0)', [epic]);
    return take();
  }
  /** Releases only if the dirty value it read is unchanged: a markDirty that arrives in between is not lost */
  async unlockEpic(epic: string, token: string): Promise<{ dirty: boolean }> {
    for (let attempt = 1; ; attempt++) {
      const r = await this.db.one('SELECT dirty FROM epic_lock WHERE epic = ? AND lock_token = ?', [epic, token]);
      if (r === null) return { dirty: false };
      const dirty = num(r.dirty, 'epic_lock.dirty');
      const released = await this.db.exec(
        'UPDATE epic_lock SET lock_token = NULL, locked_at = NULL, dirty = 0 WHERE epic = ? AND lock_token = ? AND dirty = ?', [epic, token, dirty]);
      if (released > 0) return { dirty: dirty === 1 };
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Could not release the lock of ${epic}: too many writes at once`);
    }
  }
  async markDirty(epic: string): Promise<void> {
    await this.db.exec(
      'INSERT INTO epic_lock (epic, lock_token, locked_at, dirty) VALUES (?, NULL, NULL, 1) ON DUPLICATE KEY UPDATE dirty = 1', [fit(epic, 100, 'epic')]);
  }

  // ---- evaluations
  addEvaluation(e: { epic: string; at: string; model: string; reason: EvalReason; inputHash: string; evaluation: Evaluation; inputTokens: number; outputTokens: number }): Promise<number> {
    return this.insertWithNewId('evaluation', ['epic', 'evaluated_at', 'model', 'reason', 'input_hash', 'evaluation', 'input_tokens', 'output_tokens'],
      [fit(e.epic, 100, 'epic'), e.at, e.model, fit(e.reason, 16, 'reason'), e.inputHash, JSON.stringify(e.evaluation), e.inputTokens, e.outputTokens]);
  }

  // ---- ledger
  /**
   * Reads in a single statement (a single snapshot) the MAX(id), the identical row if it exists and the last one of the chain; computes
   * n and rowHash; inserts. If it collides (another row with that n or that id, or the same row saved at the same time), it reads again,
   * up to LEDGER_RETRIES times.
   */
  async appendLedger(raw: LedgerInput, rawCapturedAt: string): Promise<LedgerRow> {
    // What is signed is what the database returns: the well-formed text
    const input: LedgerInput = {
      epic: wellFormed(raw.epic), issue: wellFormed(raw.issue), kind: wellFormed(raw.kind) as LedgerKind, text: wellFormed(raw.text),
      author: { key: wellFormed(raw.author.key), name: wellFormed(raw.author.name) },
      jiraDate: raw.jiraDate === null ? null : wellFormed(raw.jiraDate), sourceId: wellFormed(raw.sourceId), supersedes: raw.supersedes,
    };
    const capturedAt = wellFormed(rawCapturedAt);
    const epic = fit(input.epic, 100, 'epic');
    fit(input.issue, 100, 'issue');
    fit(input.kind, 16, 'kind');
    fit(input.sourceId, 512, 'sourceId');
    const ch = contentHash(input.text);
    for (let attempt = 1; ; attempt++) {
      const s = (await this.db.one(
        `SELECT (SELECT COALESCE(MAX(id), 0) FROM ledger) AS max_id,
           (SELECT id FROM ledger WHERE epic = ? AND kind = ? AND source_id = ? AND content_hash = ?) AS same_id,
           (SELECT n FROM ledger WHERE epic = ? ORDER BY n DESC LIMIT 1) AS last_n,
           (SELECT row_hash FROM ledger WHERE epic = ? ORDER BY n DESC LIMIT 1) AS last_hash`,
        [epic, input.kind, input.sourceId, ch, epic, epic]))!;
      if (s.same_id !== null && s.same_id !== undefined) {
        const same = await this.db.one(`SELECT ${LEDGER_COLS} FROM ledger WHERE id = ?`, [num(s.same_id, 'ledger.id')]);
        if (same !== null) return toLedgerRow(same);
      }
      const n = (numOrNull(s.last_n, 'ledger.n') ?? 0) + 1;
      const prevHash = strOrNull(s.last_hash) ?? GENESIS;
      const body = {
        epic, issue: input.issue, kind: input.kind, text: input.text, author: { key: input.author.key, name: input.author.name },
        jiraDate: input.jiraDate, sourceId: input.sourceId, supersedes: input.supersedes, n, capturedAt, contentHash: ch,
      };
      const row: LedgerRow = { ...body, id: num(s.max_id, 'ledger.max_id') + 1, prevHash, rowHash: rowHash(prevHash, body) };
      let dupMessage = '';
      try {
        await this.db.exec(
          `INSERT INTO ledger (${LEDGER_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [row.id, epic, n, row.issue, row.kind, row.text, row.author.key, row.author.name, row.jiraDate, row.sourceId,
            row.supersedes === null ? null : int(row.supersedes, 'supersedes'), capturedAt, ch, prevHash, row.rowHash]);
        return row;
      } catch (e) {
        if (!isDuplicateKey(e)) throw e;
        dupMessage = e instanceof Error ? e.message : String(e);
      }
      // It hit a unique key. If it is the same row (epic, kind, source and content), the existing one is returned:
      // on Forge SQL (TiDB) the subquery above did not find it in the self-test of 2026-12-09, so it is looked up separately
      const dup = await this.db.one(`SELECT ${LEDGER_COLS} FROM ledger WHERE epic = ? AND kind = ? AND source_id = ? AND content_hash = ?`,
        [epic, input.kind, input.sourceId, ch]);
      if (dup !== null) return toLedgerRow(dup);
      if (attempt > LEDGER_RETRIES) throw new Error(`Could not append to the ledger of ${epic}: too many writes at once (${dupMessage.slice(0, 200)})`);
      await ledgerPause(attempt);
    }
  }
  /** In capture order (id). With limit: the last `limit` rows, in the same order */
  async findLedger(q: { epic?: string; issue?: string; kind?: LedgerKind; sourceId?: string; limit?: number }): Promise<LedgerRow[]> {
    const where: string[] = [];
    const params: Param[] = [];
    if (q.epic !== undefined) { where.push('epic = ?'); params.push(q.epic); }
    if (q.issue !== undefined) { where.push('issue = ?'); params.push(q.issue); }
    if (q.kind !== undefined) { where.push('kind = ?'); params.push(q.kind); }
    if (q.sourceId !== undefined) { where.push('source_id = ?'); params.push(q.sourceId); }
    const cond = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    // Like the fake (slice): NaN or +Infinity give all rows; -Infinity, none
    if (q.limit === undefined || Number.isNaN(q.limit) || q.limit === Infinity) {
      return (await this.db.rows(`SELECT ${LEDGER_COLS} FROM ledger ${cond} ORDER BY id`, params)).map(toLedgerRow);
    }
    // Integer between 0 and 2^53 - 1, written without exponent: the only thing that goes inside the query text (it is unknown how Forge binds a LIMIT ?)
    const limit = Math.min(Math.max(0, Math.floor(q.limit)), Number.MAX_SAFE_INTEGER);
    return (await this.db.rows(`SELECT ${LEDGER_COLS} FROM (SELECT ${LEDGER_COLS} FROM ledger ${cond} ORDER BY id DESC LIMIT ${limit}) t ORDER BY id`, params))
      .map(toLedgerRow);
  }
  async ledgerCounts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const r of await this.db.rows('SELECT epic, COUNT(*) AS c FROM ledger GROUP BY epic')) out[str(r.epic)] = num(r.c, 'ledger count');
    return out;
  }
  async heads(): Promise<Record<string, Head>> {
    const out: Record<string, Head> = {};
    const rows = await this.db.rows(
      'SELECT l.epic, l.n, l.row_hash FROM ledger l JOIN (SELECT epic, MAX(n) AS n FROM ledger GROUP BY epic) m ON m.epic = l.epic AND m.n = l.n');
    for (const r of rows) out[str(r.epic)] = { n: num(r.n, 'ledger.n'), rowHash: str(r.row_hash) };
    return out;
  }
  async frozenHeads(): Promise<Record<string, Head[]>> {
    const out: Record<string, Head[]> = {};
    for (const r of await this.db.rows('SELECT heads FROM frozen ORDER BY id')) {
      for (const [e, h] of Object.entries(JSON.parse(str(r.heads)) as Record<string, Head>)) (out[e] ??= []).push(h);
    }
    return out;
  }

  // ---- hours: each replaceHours writes a new batch and then moves the epic's pointer to that batch, so a
  // reader sees the previous batch or the new one complete, never a half-written one. The batch number comes from the database (MAX + 1), not the
  // clock: a later replaceHours always wins; if two run at once, the one that requested its batch later wins.
  async replaceHours(epic: string, rows: HoursRow[]): Promise<void> {
    fit(epic, 100, 'epic');
    for (const h of rows) if (h.epic !== epic) throw new Error(`replaceHours(${epic}) got a row of ${h.epic}`);
    const batch = await this.insertWithNewId('hours_batch', ['epic'], [epic]);
    for (let i = 0; i < rows.length; i += HOURS_PER_INSERT) {
      const chunk = rows.slice(i, i + HOURS_PER_INSERT);
      const params: Param[] = [];
      chunk.forEach((h, j) => {
        const year = new Date(h.started).getUTCFullYear();
        params.push(epic, batch, i + j, h.issue, h.worklogId, h.person.key, h.person.name, h.started, Number.isNaN(year) ? 0 : year, h.seconds);
      });
      await this.db.exec(
        `INSERT INTO hours (epic, batch_id, seq, issue, worklog_id, person_key, person_name, started, started_year, seconds) VALUES ${
          chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`, params);
    }
    await this.db.exec('INSERT INTO hours_current (epic, batch_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE batch_id = GREATEST(batch_id, ?)', [epic, batch, batch]);
    // The new batch is already published: if deleting the previous ones fails, the next replaceHours deletes them
    try {
      await this.db.exec('DELETE FROM hours WHERE epic = ? AND batch_id < (SELECT batch_id FROM hours_current WHERE epic = ?)', [epic, epic]);
    } catch { /* cleaned up next time */ }
  }
  /** Hours whose `started` falls in that UTC year, from epics with a saved project of the requested mode */
  async listHours(fiscalYear: number, mode: Mode): Promise<HoursRow[]> {
    const rows = await this.db.rows(
      `SELECT h.epic, h.issue, h.worklog_id, h.person_key, h.person_name, h.started, h.seconds
       FROM hours h
       JOIN hours_current c ON c.epic = h.epic AND c.batch_id = h.batch_id
       JOIN component k ON k.epic = h.epic
       WHERE h.started_year = ? AND k.is_sample = ?
       ORDER BY h.epic, h.seq`,
      [int(fiscalYear, 'fiscalYear'), mode === 'sample' ? 1 : 0]);
    return rows.map((r) => ({
      epic: str(r.epic), issue: str(r.issue), worklogId: str(r.worklog_id), person: { key: str(r.person_key), name: str(r.person_name) },
      started: str(r.started), seconds: num(r.seconds, 'hours.seconds'),
    }));
  }

  // ---- rates
  async listRates(): Promise<Rate[]> {
    return (await this.db.rows('SELECT person, person_name, hourly_cost_cents, rate_class FROM rate ORDER BY person')).map((r) => ({
      person: str(r.person), name: str(r.person_name), hourlyCostCents: num(r.hourly_cost_cents, 'rate.hourly_cost_cents'), rateClass: str(r.rate_class) as Rate['rateClass'],
    }));
  }
  async upsertRates(rates: Rate[]): Promise<void> {
    for (const r of rates) {
      await this.db.exec(
        'INSERT INTO rate (person, person_name, hourly_cost_cents, rate_class) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE person_name = ?, hourly_cost_cents = ?, rate_class = ?',
        [fit(r.person, 255, 'rate person'), r.name, r.hourlyCostCents, fit(r.rateClass, 16, 'rateClass'), r.name, r.hourlyCostCents, r.rateClass]);
    }
  }

  // ---- questions
  /** In creation order (id) */
  async questions(q: { epic?: string; issue?: string; status?: StoredQuestion['status']; askedOfKey?: string }): Promise<StoredQuestion[]> {
    const where: string[] = [];
    const params: Param[] = [];
    if (q.epic !== undefined) { where.push('epic = ?'); params.push(q.epic); }
    if (q.issue !== undefined) { where.push('issue = ?'); params.push(q.issue); }
    if (q.status !== undefined) { where.push('status = ?'); params.push(q.status); }
    if (q.askedOfKey !== undefined) { where.push('asked_of_key = ?'); params.push(q.askedOfKey); }
    const cond = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    return (await this.db.rows(`SELECT ${QUESTION_COLS} FROM question ${cond} ORDER BY id`, params)).map(toQuestion);
  }
  addQuestion(q: Omit<StoredQuestion, 'id'>): Promise<number> {
    return this.insertWithNewId('question', ['epic', 'issue', 'test_key', 'body', 'status', 'outcome', 'asked_at', 'asked_of_key', 'asked_of_name', 'comment_id'], [
      fit(q.epic, 100, 'epic'), fit(q.issue, 100, 'issue'), fit(q.test, 32, 'test'), q.text, fit(q.status, 16, 'status'),
      q.outcome === null ? null : fit(q.outcome, 16, 'outcome'), q.askedAt,
      q.askedOf === null ? null : fit(q.askedOf.key, 255, 'askedOf.key'), q.askedOf?.name ?? null, q.commentId,
    ]);
  }
  /** Changes only what the patch names (undefined keys do not count). If it does not exist, it does nothing */
  async updateQuestion(id: number, patch: Partial<StoredQuestion>): Promise<void> {
    const sets: string[] = [];
    const params: Param[] = [];
    const set = (col: string, v: Param) => { sets.push(`${col} = ?`); params.push(v); };
    if (patch.epic !== undefined) set('epic', fit(patch.epic, 100, 'epic'));
    if (patch.issue !== undefined) set('issue', fit(patch.issue, 100, 'issue'));
    if (patch.test !== undefined) set('test_key', fit(patch.test, 32, 'test'));
    if (patch.text !== undefined) set('body', patch.text);
    if (patch.status !== undefined) set('status', fit(patch.status, 16, 'status'));
    if (patch.outcome !== undefined) set('outcome', patch.outcome === null ? null : fit(patch.outcome, 16, 'outcome'));
    if (patch.askedAt !== undefined) set('asked_at', patch.askedAt);
    if (patch.askedOf !== undefined) {
      set('asked_of_key', patch.askedOf === null ? null : fit(patch.askedOf.key, 255, 'askedOf.key'));
      set('asked_of_name', patch.askedOf?.name ?? null);
    }
    if (patch.commentId !== undefined) set('comment_id', patch.commentId);
    if (sets.length === 0) return;
    await this.db.exec(`UPDATE question SET ${sets.join(', ')} WHERE id = ?`, [...params, int(id, 'question id')]);
  }

  // ---- links: identity (epic, ticket, kind, sha256 of the id), so a long id does not hit an index length limit
  async upsertLinks(epic: string, issue: string, items: LinkedItem[]): Promise<LinkedItem[]> {
    fit(epic, 100, 'epic');
    fit(issue, 100, 'issue');
    const added: LinkedItem[] = [];
    for (const item of items) {
      const kind = fit(item.kind, 16, 'link kind');
      const hash = sha256(wellFormed(item.id));
      const data = JSON.stringify({ ...item, issue });
      for (let attempt = 1; ; attempt++) {
        const s = (await this.db.one(
          `SELECT (SELECT COALESCE(MAX(id), 0) FROM link) AS max_id,
             (SELECT id FROM link WHERE epic = ? AND issue = ? AND kind = ? AND item_hash = ?) AS same_id`,
          [epic, issue, kind, hash]))!;
        if (s.same_id !== null && s.same_id !== undefined) {
          await this.db.exec('UPDATE link SET data = ? WHERE id = ?', [data, num(s.same_id, 'link.id')]);
          break;
        }
        if (await this.db.tryInsert('INSERT INTO link (id, epic, issue, kind, item_hash, data) VALUES (?, ?, ?, ?, ?, ?)',
          [num(s.max_id, 'link.max_id') + 1, epic, issue, kind, hash, data])) {
          added.push(structuredClone(item));
          break;
        }
        if (attempt >= MAX_ATTEMPTS) throw new Error(`Could not save the links of ${issue}: too many writes at once`);
        await pause(attempt);
      }
    }
    return added;
  }
  /** In the order they arrived */
  async getLinks(epic: string): Promise<LinkedItem[]> {
    return (await this.db.rows('SELECT data FROM link WHERE epic = ? ORDER BY id', [epic])).map((r) => JSON.parse(str(r.data)) as LinkedItem);
  }

  // ---- frozen tables
  saveFrozen(f: Omit<FrozenTable, 'id'>): Promise<number> {
    const { heads, ...rest } = f;
    return this.insertWithNewId('frozen', ['fiscal_year', 'run_mode', 'data', 'heads'],
      [int(f.fiscalYear, 'fiscalYear'), fit(f.mode, 8, 'mode'), JSON.stringify(rest), JSON.stringify(heads)]);
  }
  async getFrozen(id: number): Promise<FrozenTable | null> {
    const r = await this.db.one('SELECT id, data, heads FROM frozen WHERE id = ?', [int(id, 'frozen id')]);
    return r === null ? null : toFrozen(r);
  }
  async latestFrozen(fiscalYear: number, mode: Mode): Promise<FrozenTable | null> {
    const r = await this.db.one('SELECT id, data, heads FROM frozen WHERE fiscal_year = ? AND run_mode = ? ORDER BY id DESC LIMIT 1', [int(fiscalYear, 'fiscalYear'), mode]);
    return r === null ? null : toFrozen(r);
  }

  // ---- usage: one row per group with the total (usage_bucket) and one per group and day (usage_day). A single two-table
  // UPDATE checks both limits and adds 1 to both, so a late reservation for a full day does not get through even if another
  // day has already started, and each day keeps its own count.
  async reserveUsage(day: string, bucket: 'eval' | 'diag' | 'selftest'): Promise<'ok' | 'day' | 'total'> {
    const cap = LIMITS[bucket];
    if (cap === undefined) throw new Error(`unknown usage bucket: ${String(bucket)}`);
    fit(day, 16, 'day');
    for (let attempt = 1; ; attempt++) {
      const reserved = await this.db.exec(
        `UPDATE usage_bucket b JOIN usage_day d ON d.bucket = b.bucket SET b.total = b.total + 1, d.n = d.n + 1
         WHERE b.bucket = ? AND d.day_key = ? AND b.total < ? AND d.n < ?`,
        [bucket, day, cap.total, cap.perDay]);
      if (reserved > 0) return 'ok';
      const r = (await this.db.one(
        'SELECT (SELECT total FROM usage_bucket WHERE bucket = ?) AS total, (SELECT n FROM usage_day WHERE bucket = ? AND day_key = ?) AS n',
        [bucket, bucket, day]))!;
      const total = numOrNull(r.total, 'usage_bucket.total');
      const n = numOrNull(r.n, 'usage_day.n');
      // Counts only grow: a limit seen as reached never goes back
      if (total !== null && total >= cap.total) return 'total';
      if (n !== null && n >= cap.perDay) return 'day';
      if (attempt >= 5) throw new Error(`Could not reserve usage of ${bucket}: too many writes at once`);
      // A row is missing (the first reservation of the group or the day) or another reservation got in between: create what is missing and repeat
      if (total === null) await this.db.tryInsert('INSERT INTO usage_bucket (bucket, total) VALUES (?, 0)', [bucket]);
      if (n === null) await this.db.tryInsert('INSERT INTO usage_day (bucket, day_key, n) VALUES (?, ?, 0)', [bucket, day]);
    }
  }
  /** Tokens are added up per day; usageSummary gives the total of all days */
  async addTokens(day: string, inTok: number, outTok: number): Promise<void> {
    await this.db.exec(
      'INSERT INTO token_day (day_key, input_tokens, output_tokens) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE input_tokens = input_tokens + ?, output_tokens = output_tokens + ?',
      [fit(day, 16, 'day'), inTok, outTok, inTok, outTok]);
  }
  async usageSummary(day: string): Promise<Diagnostics['usage']> {
    const r = (await this.db.one(
      `SELECT (SELECT total FROM usage_bucket WHERE bucket = 'eval') AS eval_total,
         (SELECT n FROM usage_day WHERE bucket = 'eval' AND day_key = ?) AS eval_today,
         (SELECT total FROM usage_bucket WHERE bucket = 'diag') AS diag_total,
         (SELECT COALESCE(SUM(input_tokens), 0) FROM token_day) AS input_tokens,
         (SELECT COALESCE(SUM(output_tokens), 0) FROM token_day) AS output_tokens`, [day]))!;
    return {
      evalToday: numOrNull(r.eval_today, 'eval today') ?? 0,
      evalTotal: numOrNull(r.eval_total, 'eval total') ?? 0,
      diagTotal: numOrNull(r.diag_total, 'diag total') ?? 0,
      inputTokens: num(r.input_tokens, 'input tokens'),
      outputTokens: num(r.output_tokens, 'output tokens'),
    };
  }

  // ---- idempotent operations
  async reserveOp(opId: string): Promise<{ fresh: true } | { fresh: false; result: unknown | null }> {
    if (await this.db.tryInsert('INSERT INTO op (op_id, done, result) VALUES (?, 0, NULL)', [fit(opId, 255, 'opId')])) return { fresh: true };
    const r = await this.db.one('SELECT done, result FROM op WHERE op_id = ?', [opId]);
    return { fresh: false, result: r !== null && num(r.done, 'op.done') === 1 ? dec(r.result) : null };
  }
  async finishOp(opId: string, result: unknown): Promise<void> {
    const json = enc(result);
    await this.db.exec('INSERT INTO op (op_id, done, result) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE done = 1, result = ?', [fit(opId, 255, 'opId'), json, json]);
  }

  // ---- jobs
  /** One per (kind, key): the unique key decides who creates it */
  async createJobOnce(kind: Job['kind'], key: string, data: unknown): Promise<{ id: number; created: boolean }> {
    fit(kind, 16, 'job kind');
    fit(key, 255, 'job key');
    for (let attempt = 1; ; attempt++) {
      const s = (await this.db.one(
        'SELECT (SELECT COALESCE(MAX(id), 0) FROM job) AS max_id, (SELECT id FROM job WHERE kind = ? AND job_key = ?) AS same_id', [kind, key]))!;
      if (s.same_id !== null && s.same_id !== undefined) return { id: num(s.same_id, 'job.id'), created: false };
      const id = num(s.max_id, 'job.max_id') + 1;
      if (await this.db.tryInsert(
        "INSERT INTO job (id, kind, job_key, status, data, progress, error_text) VALUES (?, ?, ?, 'queued', ?, '', NULL)", [id, kind, key, enc(data)])) {
        return { id, created: true };
      }
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Could not create the ${kind} job: too many writes at once`);
      await pause(attempt);
    }
  }
  async getJob(id: number): Promise<Job | null> {
    const r = await this.db.one(`SELECT ${JOB_COLS} FROM job WHERE id = ?`, [int(id, 'job id')]);
    return r === null ? null : toJob(r);
  }
  /** Changes only what the patch names. If it does not exist, it does nothing */
  async updateJob(id: number, patch: Partial<Job>): Promise<void> {
    const sets: string[] = [];
    const params: Param[] = [];
    const set = (col: string, v: Param) => { sets.push(`${col} = ?`); params.push(v); };
    if (patch.kind !== undefined) set('kind', fit(patch.kind, 16, 'job kind'));
    if (patch.key !== undefined) set('job_key', fit(patch.key, 255, 'job key'));
    if (patch.status !== undefined) set('status', fit(patch.status, 16, 'job status'));
    if (patch.data !== undefined) set('data', enc(patch.data));
    if (patch.progress !== undefined) set('progress', patch.progress);
    if (patch.error !== undefined) set('error_text', patch.error);
    if (sets.length === 0) return;
    await this.db.exec(`UPDATE job SET ${sets.join(', ')} WHERE id = ?`, [...params, int(id, 'job id')]);
  }
  claimJobItem(jobId: number, item: number): Promise<boolean> {
    return this.db.tryInsert('INSERT INTO job_item (job_id, item, saved, result) VALUES (?, ?, 0, NULL)', [int(jobId, 'job id'), int(item, 'job item')]);
  }
  async saveJobItem(jobId: number, item: number, result: unknown): Promise<void> {
    const json = enc(result);
    await this.db.exec('INSERT INTO job_item (job_id, item, saved, result) VALUES (?, ?, 1, ?) ON DUPLICATE KEY UPDATE saved = 1, result = ?',
      [int(jobId, 'job id'), int(item, 'job item'), json, json]);
  }
  async listJobItems(jobId: number): Promise<{ item: number; result: unknown }[]> {
    return (await this.db.rows('SELECT item, result FROM job_item WHERE job_id = ? AND saved = 1 ORDER BY item', [int(jobId, 'job id')]))
      .map((r) => ({ item: num(r.item, 'job_item.item'), result: dec(r.result) }));
  }
}
