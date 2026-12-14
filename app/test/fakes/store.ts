// In-memory fake of StorePort, with the same semantics Forge SQL will have.
// What this fake pins down that the contract did not say is in the notes of each method.
// Everything going in and out is copied (structuredClone): as in a database, changing a returned
// object does not change what is stored.
import type { StorePort } from '../../src/ports';
import type {
  Component, Diagnostics, EvalReason, Evaluation, FrozenTable, Head, HoursRow, Job, LedgerInput, LedgerKind,
  LedgerRow, LinkedItem, Mode, Rate, Settings, StoredQuestion,
} from '../../src/core/types';
import { Faults } from './faults';
import { GENESIS, contentHash, rowHash } from './ledgerHash';

/** reserveUsage limits per bucket. Same values as LIMITS in src/app/evaluateEpic.ts; only here in the fake */
export const USAGE_CAPS = {
  eval: { perDay: 30, total: 100 },
  diag: { perDay: 300, total: 900 },
  selftest: { perDay: 3, total: 5 },
} as const;
export type UsageBucket = keyof typeof USAGE_CAPS;

const QUEUED_MS = 5 * 60_000;
const LOCK_MS = 16 * 60_000;
const ms = (iso: string): number => Date.parse(iso);
const copy = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

/** New project with default values (markQueued creates it this way, but in state 'queued'): name = epic key, Jira project = key prefix, 49(d) type `All Others` by default (design) */
export function newComponent(epic: string, over: Partial<Component> = {}): Component {
  return {
    epic, projectKey: epic.split('-')[0] ?? epic, name: epic, isSample: false, type49d: 'All Others', software49e: null,
    verdict: null, latest: null, inputHash: null, truncated: false,
    claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    state: 'idle', lastError: null, ...over,
  };
}

export const EMPTY_SETTINGS: Settings = { fiscalYear: null, entityName: '', ein: '', businessCode: '', activeProjects: [], financeAccountIds: [] };

export interface StoredEvaluation { id: number; epic: string; at: string; model: string; reason: EvalReason; inputHash: string; evaluation: Evaluation; inputTokens: number; outputTokens: number }

/** Internal state, exposed so tests can read or prepare it. Changing it by hand skips the port rules */
export interface FakeStoreState {
  settings: Settings;
  components: Map<string, Component>;
  evaluations: StoredEvaluation[];
  ledger: LedgerRow[];
  /** epic → time of the pending request (markQueued) */
  queuedAt: Map<string, string>;
  /** epic → the state markQueued replaced with 'queued', so clearQueued can restore it */
  queuedPrev: Map<string, Component['state']>;
  locks: Map<string, { token: string; at: string }>;
  dirty: Set<string>;
  hours: HoursRow[];
  rates: Map<string, Rate>;
  questions: StoredQuestion[];
  /** Each link with the epic it was saved under */
  links: { epic: string; item: LinkedItem }[];
  frozen: FrozenTable[];
  /** `${day}|${bucket}` → reservations */
  usage: Map<string, number>;
  tokens: { input: number; output: number };
  ops: Map<string, { done: boolean; result: unknown }>;
  jobs: Job[];
  /** `${jobId}|${item}` → taken and, if saved, its result */
  jobItems: Map<string, { saved: boolean; result: unknown }>;
}

export class FakeStore implements StorePort {
  readonly state: FakeStoreState = {
    settings: copy(EMPTY_SETTINGS), components: new Map(), evaluations: [], ledger: [], queuedAt: new Map(), queuedPrev: new Map(), locks: new Map(),
    dirty: new Set(), hours: [], rates: new Map(), questions: [], links: [], frozen: [], usage: new Map(),
    tokens: { input: 0, output: 0 }, ops: new Map(), jobs: [], jobItems: new Map(),
  };
  /** Faults on request: `store.faults.fail('addEvaluation')` makes the next call throw */
  readonly faults = new Faults();
  private nextId = { ledger: 1, evaluation: 1, question: 1, frozen: 1, job: 1 };

  // ---- settings
  getSettings(): Promise<Settings> {
    return this.faults.run('getSettings', () => copy(this.state.settings));
  }
  /** Merges the patch; keys with undefined change nothing */
  saveSettings(patch: Partial<Settings>): Promise<void> {
    return this.faults.run('saveSettings', () => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      this.state.settings = { ...this.state.settings, ...copy(clean) };
    });
  }

  // ---- projects
  getComponent(epic: string): Promise<Component | null> {
    return this.faults.run('getComponent', () => copy(this.state.components.get(epic) ?? null));
  }
  /** Sorted by epic key */
  listComponents(mode: Mode): Promise<Component[]> {
    return this.faults.run('listComponents', () =>
      [...this.state.components.values()].filter((c) => c.isSample === (mode === 'sample')).sort((a, b) => cmp(a.epic, b.epic)).map(copy));
  }
  /** Replaces the whole project */
  upsertComponent(c: Component): Promise<void> {
    return this.faults.run('upsertComponent', () => { this.state.components.set(c.epic, copy(c)); });
  }

  // ---- requests, lock and marks
  /**
   * False if there is a request less than 5 min old (at exactly 5 min it has expired), and then nothing changes.
   * True: sets state 'queued' (only that field; if it is 'evaluating' it leaves it). If there is no project, creates it with newComponent in 'queued'
   */
  markQueued(epic: string, now: string): Promise<boolean> {
    return this.faults.run('markQueued', () => {
      const prev = this.state.queuedAt.get(epic);
      if (prev !== undefined && ms(now) - ms(prev) < QUEUED_MS) return false;
      this.state.queuedAt.set(epic, now);
      const c = this.state.components.get(epic);
      if (c === undefined) {
        this.state.components.set(epic, newComponent(epic, { state: 'queued' }));
        this.state.queuedPrev.set(epic, 'idle');
      } else if (c.state !== 'evaluating' && c.state !== 'queued') {
        this.state.queuedPrev.set(epic, c.state);
        c.state = 'queued';
      }
      return true;
    });
  }
  /** Deletes the pending request (push failed) and, if the state is still 'queued', restores the one markQueued replaced */
  clearQueued(epic: string): Promise<void> {
    return this.faults.run('clearQueued', () => {
      this.state.queuedAt.delete(epic);
      const prev = this.state.queuedPrev.get(epic);
      const c = this.state.components.get(epic);
      if (prev !== undefined && c?.state === 'queued') c.state = prev;
      this.state.queuedPrev.delete(epic);
    });
  }
  /**
   * Epics with no live lock and with pending work: a request 5 min old or more, a dirty mark, an answered question,
   * or a project in queued/evaluating (with no live lock and no recent request, it has been stuck longer than the lock).
   * Sorted by key.
   */
  stalled(now: string): Promise<string[]> {
    return this.faults.run('stalled', () => {
      const t = ms(now);
      const lockLive = (e: string) => { const l = this.state.locks.get(e); return l !== undefined && t - ms(l.at) < LOCK_MS; };
      const freshRequest = (e: string) => { const q = this.state.queuedAt.get(e); return q !== undefined && t - ms(q) < QUEUED_MS; };
      const out = new Set<string>();
      for (const [e, q] of this.state.queuedAt) if (t - ms(q) >= QUEUED_MS) out.add(e);
      for (const e of this.state.dirty) out.add(e);
      for (const q of this.state.questions) if (q.status === 'answered') out.add(q.epic);
      for (const c of this.state.components.values()) if ((c.state === 'queued' || c.state === 'evaluating') && !freshRequest(c.epic)) out.add(c.epic);
      return [...out].filter((e) => !lockLive(e)).sort(cmp);
    });
  }
  /** False while there is a lock less than 16 min old, even with the same token. The project does not need to exist. Taking it deletes the pending request (and the state saved for clearQueued) */
  tryLockEpic(epic: string, token: string, now: string): Promise<boolean> {
    return this.faults.run('tryLockEpic', () => {
      const l = this.state.locks.get(epic);
      if (l !== undefined && ms(now) - ms(l.at) < LOCK_MS) return false;
      this.state.locks.set(epic, { token, at: now });
      this.state.queuedAt.delete(epic);
      this.state.queuedPrev.delete(epic);
      return true;
    });
  }
  /** Only the owner releases; on release it returns and clears the dirty mark. Another token: { dirty: false } and nothing changes */
  unlockEpic(epic: string, token: string): Promise<{ dirty: boolean }> {
    return this.faults.run('unlockEpic', () => {
      const l = this.state.locks.get(epic);
      if (l === undefined || l.token !== token) return { dirty: false };
      this.state.locks.delete(epic);
      const dirty = this.state.dirty.delete(epic);
      return { dirty };
    });
  }
  markDirty(epic: string): Promise<void> {
    return this.faults.run('markDirty', () => { this.state.dirty.add(epic); });
  }

  // ---- evaluations
  addEvaluation(e: Omit<StoredEvaluation, 'id'>): Promise<number> {
    return this.faults.run('addEvaluation', () => {
      const id = this.nextId.evaluation++;
      this.state.evaluations.push({ id, ...copy(e) });
      return id;
    });
  }

  // ---- ledger
  appendLedger(input: LedgerInput, capturedAt: string): Promise<LedgerRow> {
    return this.faults.run('appendLedger', () => {
      const ch = contentHash(input.text);
      const same = this.state.ledger.find((r) => r.epic === input.epic && r.kind === input.kind && r.sourceId === input.sourceId && r.contentHash === ch);
      if (same) return copy(same);
      let last: LedgerRow | undefined;
      for (const r of this.state.ledger) if (r.epic === input.epic && (last === undefined || r.n > last.n)) last = r;
      const prevHash = last?.rowHash ?? GENESIS;
      const base = { ...copy(input), n: (last?.n ?? 0) + 1, capturedAt, contentHash: ch };
      const row: LedgerRow = { ...base, id: this.nextId.ledger++, prevHash, rowHash: rowHash(prevHash, base) };
      this.state.ledger.push(row);
      return copy(row);
    });
  }
  /** In capture order (id), oldest to newest. With limit: the last `limit` rows, in the same order */
  findLedger(q: { epic?: string; issue?: string; kind?: LedgerKind; sourceId?: string; limit?: number }): Promise<LedgerRow[]> {
    return this.faults.run('findLedger', () => {
      const rows = this.state.ledger.filter((r) =>
        (q.epic === undefined || r.epic === q.epic) && (q.issue === undefined || r.issue === q.issue)
        && (q.kind === undefined || r.kind === q.kind) && (q.sourceId === undefined || r.sourceId === q.sourceId));
      return (q.limit === undefined ? rows : rows.slice(Math.max(0, rows.length - q.limit))).map(copy);
    });
  }
  ledgerCounts(): Promise<Record<string, number>> {
    return this.faults.run('ledgerCounts', () => {
      const out: Record<string, number> = {};
      for (const r of this.state.ledger) out[r.epic] = (out[r.epic] ?? 0) + 1;
      return out;
    });
  }
  heads(): Promise<Record<string, Head>> {
    return this.faults.run('heads', () => {
      const out: Record<string, Head> = {};
      for (const r of this.state.ledger) { const h = out[r.epic]; if (h === undefined || r.n > h.n) out[r.epic] = { n: r.n, rowHash: r.rowHash }; }
      return out;
    });
  }
  /** Per epic, one hash for each frozen table that includes it, in freeze order */
  frozenHeads(): Promise<Record<string, Head[]>> {
    return this.faults.run('frozenHeads', () => {
      const out: Record<string, Head[]> = {};
      for (const f of this.state.frozen) for (const [e, h] of Object.entries(f.heads)) (out[e] ??= []).push(copy(h));
      return out;
    });
  }

  // ---- hours and rates
  replaceHours(epic: string, rows: HoursRow[]): Promise<void> {
    return this.faults.run('replaceHours', () => {
      this.state.hours = this.state.hours.filter((h) => h.epic !== epic).concat(rows.map(copy));
    });
  }
  /** Hours whose `started` falls in that calendar year (UTC), from epics with a saved project of the requested mode. Without a project: left out */
  listHours(fiscalYear: number, mode: Mode): Promise<HoursRow[]> {
    return this.faults.run('listHours', () => this.state.hours.filter((h) => {
      const c = this.state.components.get(h.epic);
      return c !== undefined && c.isSample === (mode === 'sample') && new Date(h.started).getUTCFullYear() === fiscalYear;
    }).map(copy));
  }
  /** Sorted by person */
  listRates(): Promise<Rate[]> {
    return this.faults.run('listRates', () => [...this.state.rates.values()].sort((a, b) => cmp(a.person, b.person)).map(copy));
  }
  upsertRates(rates: Rate[]): Promise<void> {
    return this.faults.run('upsertRates', () => { for (const r of rates) this.state.rates.set(r.person, copy(r)); });
  }

  // ---- questions
  /** In creation order (id) */
  questions(q: { epic?: string; issue?: string; status?: StoredQuestion['status']; askedOfKey?: string }): Promise<StoredQuestion[]> {
    return this.faults.run('questions', () => this.state.questions.filter((x) =>
      (q.epic === undefined || x.epic === q.epic) && (q.issue === undefined || x.issue === q.issue)
      && (q.status === undefined || x.status === q.status) && (q.askedOfKey === undefined || x.askedOf?.key === q.askedOfKey)).map(copy));
  }
  addQuestion(q: Omit<StoredQuestion, 'id'>): Promise<number> {
    return this.faults.run('addQuestion', () => {
      const id = this.nextId.question++;
      this.state.questions.push({ ...copy(q), id });
      return id;
    });
  }
  /** If it does not exist, does nothing (like an UPDATE with no rows) */
  updateQuestion(id: number, patch: Partial<StoredQuestion>): Promise<void> {
    return this.faults.run('updateQuestion', () => {
      const i = this.state.questions.findIndex((x) => x.id === id);
      if (i >= 0) this.state.questions[i] = { ...this.state.questions[i]!, ...copy(patch), id };
    });
  }

  // ---- links
  /** Identity of a link: (epic, ticket, kind, id). A known one in that epic is updated and not returned; nothing is ever deleted */
  upsertLinks(epic: string, issue: string, items: LinkedItem[]): Promise<LinkedItem[]> {
    return this.faults.run('upsertLinks', () => {
      const added: LinkedItem[] = [];
      for (const item of items) {
        const i = this.state.links.findIndex((l) => l.epic === epic && l.item.issue === issue && l.item.kind === item.kind && l.item.id === item.id);
        if (i >= 0) this.state.links[i] = { epic, item: { ...copy(item), issue } };
        else { this.state.links.push({ epic, item: { ...copy(item), issue } }); added.push(copy(item)); }
      }
      return added;
    });
  }
  /** The links saved under that epic, in the order they arrived */
  getLinks(epic: string): Promise<LinkedItem[]> {
    return this.faults.run('getLinks', () => this.state.links.filter((l) => l.epic === epic).map((l) => copy(l.item)));
  }

  // ---- frozen tables
  saveFrozen(f: Omit<FrozenTable, 'id'>): Promise<number> {
    return this.faults.run('saveFrozen', () => {
      const id = this.nextId.frozen++;
      this.state.frozen.push({ ...copy(f), id });
      return id;
    });
  }
  getFrozen(id: number): Promise<FrozenTable | null> {
    return this.faults.run('getFrozen', () => copy(this.state.frozen.find((f) => f.id === id) ?? null));
  }
  latestFrozen(fiscalYear: number, mode: Mode): Promise<FrozenTable | null> {
    return this.faults.run('latestFrozen', () => {
      const all = this.state.frozen.filter((f) => f.fiscalYear === fiscalYear && f.mode === mode);
      return copy(all[all.length - 1] ?? null);
    });
  }

  // ---- usage
  /** If the bucket total reached its limit: 'total' (it wins if the day limit was also reached). Otherwise, if the day limit was reached: 'day'. Otherwise, adds 1 and 'ok' */
  reserveUsage(day: string, bucket: UsageBucket): Promise<'ok' | 'day' | 'total'> {
    return this.faults.run('reserveUsage', () => {
      const cap = USAGE_CAPS[bucket];
      if (this.bucketTotal(bucket) >= cap.total) return 'total';
      const key = `${day}|${bucket}`;
      const today = this.state.usage.get(key) ?? 0;
      if (today >= cap.perDay) return 'day';
      this.state.usage.set(key, today + 1);
      return 'ok';
    });
  }
  /** Tokens are added up over all days */
  addTokens(_day: string, inTok: number, outTok: number): Promise<void> {
    return this.faults.run('addTokens', () => { this.state.tokens.input += inTok; this.state.tokens.output += outTok; });
  }
  /** evalToday: eval reservations of that day; evalTotal and diagTotal: over all days; tokens: over all days */
  usageSummary(day: string): Promise<Diagnostics['usage']> {
    return this.faults.run('usageSummary', () => ({
      evalToday: this.state.usage.get(`${day}|eval`) ?? 0, evalTotal: this.bucketTotal('eval'), diagTotal: this.bucketTotal('diag'),
      inputTokens: this.state.tokens.input, outputTokens: this.state.tokens.output,
    }));
  }
  private bucketTotal(bucket: UsageBucket): number {
    let n = 0;
    for (const [k, v] of this.state.usage) if (k.endsWith(`|${bucket}`)) n += v;
    return n;
  }

  // ---- idempotent operations
  /** The first time: fresh. After that: fresh false, with the result if finishOp was already called, or null if not */
  reserveOp(opId: string): Promise<{ fresh: true } | { fresh: false; result: unknown | null }> {
    return this.faults.run('reserveOp', () => {
      const op = this.state.ops.get(opId);
      if (op === undefined) { this.state.ops.set(opId, { done: false, result: null }); return { fresh: true as const }; }
      return { fresh: false as const, result: op.done ? copy(op.result) : null };
    });
  }
  finishOp(opId: string, result: unknown): Promise<void> {
    return this.faults.run('finishOp', () => { this.state.ops.set(opId, { done: true, result: copy(result) }); });
  }

  // ---- jobs
  /** One per (kind, key). New: status queued, progress '' and error null */
  createJobOnce(kind: Job['kind'], key: string, data: unknown): Promise<{ id: number; created: boolean }> {
    return this.faults.run('createJobOnce', () => {
      const found = this.state.jobs.find((j) => j.kind === kind && j.key === key);
      if (found) return { id: found.id, created: false };
      const id = this.nextId.job++;
      this.state.jobs.push({ id, kind, key, status: 'queued', data: copy(data), progress: '', error: null });
      return { id, created: true };
    });
  }
  getJob(id: number): Promise<Job | null> {
    return this.faults.run('getJob', () => copy(this.state.jobs.find((j) => j.id === id) ?? null));
  }
  updateJob(id: number, patch: Partial<Job>): Promise<void> {
    return this.faults.run('updateJob', () => {
      const i = this.state.jobs.findIndex((j) => j.id === id);
      if (i >= 0) this.state.jobs[i] = { ...this.state.jobs[i]!, ...copy(patch), id };
    });
  }
  claimJobItem(jobId: number, item: number): Promise<boolean> {
    return this.faults.run('claimJobItem', () => {
      const key = `${jobId}|${item}`;
      if (this.state.jobItems.has(key)) return false;
      this.state.jobItems.set(key, { saved: false, result: null });
      return true;
    });
  }
  /** Saves (or replaces) the result; it also counts as taken */
  saveJobItem(jobId: number, item: number, result: unknown): Promise<void> {
    return this.faults.run('saveJobItem', () => { this.state.jobItems.set(`${jobId}|${item}`, { saved: true, result: copy(result) }); });
  }
  /** Only the items with a saved result, in item order */
  listJobItems(jobId: number): Promise<{ item: number; result: unknown }[]> {
    return this.faults.run('listJobItems', () => {
      const out: { item: number; result: unknown }[] = [];
      for (const [k, v] of this.state.jobItems) {
        const [j, i] = k.split('|');
        if (Number(j) === jobId && v.saved) out.push({ item: Number(i), result: copy(v.result) });
      }
      return out.sort((a, b) => a.item - b.item);
    });
  }
}

function cmp(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
