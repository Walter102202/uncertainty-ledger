// StorePort checks. The same checks run against the in-memory fake
// (test/fakes/store.test.ts) and against Forge SQL from the storeSelfTest resolver.
//
// Rules for these checks:
// - Each one receives only a StorePort. The dates it uses are fixed ISO text (from T0), not the real time.
// - They throw an Error with a clear message if something fails.
// - They can run on a database that already has data: each run uses new epics, opIds and keys
//   (SELFTEST-<random number>), and only looks at its own. The exception is reserveUsage: the
//   'selftest' group has a total limit of 5 that never resets, so that check passes only once
//   per database.
// - They do not touch settings or rates, which are global and belong to the person using the app.
import type { StorePort } from '../ports';
import { GENESIS, verifyChain } from '../core/ledger/chain';
import type { Component, Evaluation, FrozenTable, HoursRow, LedgerInput, LinkedItem, Person, SectionGTable } from '../core/types';

export interface StoreCheck { name: string; run(store: StorePort): Promise<void> }

const T0 = '2026-01-01T00:00:00.000Z';
/** T0 plus minutes and seconds, as ISO text */
const at = (minutes: number, seconds = 0): string => new Date(Date.parse(T0) + minutes * 60_000 + seconds * 1000).toISOString();
const HEX64 = /^[0-9a-f]{64}$/;
const PERSON: Person = { key: 'selftest:ana', name: 'Ana Selftest' };

const rand = (): string => Math.floor(Math.random() * 1e9).toString();
const tag = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const newEpic = (): string => `SELFTEST-${rand()}`;

function fail(msg: string): never { throw new Error(msg); }
function check(cond: unknown, msg: string): asserts cond { if (!cond) fail(msg); }
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x);
}
function same(actual: unknown, expected: unknown, msg: string): void {
  if (canon(actual) !== canon(expected)) fail(`${msg}: expected ${canon(expected)}, got ${canon(actual)}`);
}

function row(epic: string, over: Partial<LedgerInput> = {}): LedgerInput {
  return { epic, issue: `${epic}-I1`, kind: 'answer', text: `text ${tag()}`, author: PERSON, jiraDate: T0, sourceId: `comment:${tag()}@${T0}`, supersedes: null, ...over };
}

function component(epic: string, over: Partial<Component> = {}): Component {
  return {
    epic, projectKey: 'SELFTEST', name: `Selftest ${epic}`, isSample: false, type49d: 'All Others', software49e: null,
    verdict: null, latest: null, inputHash: null, truncated: false,
    claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    state: 'idle', lastError: null, ...over,
  };
}

function hours(epic: string, worklogId: string, started: string, seconds: number): HoursRow {
  return { epic, issue: `${epic}-I1`, worklogId, person: PERSON, started, seconds };
}

function link(issue: string, id: string, state = 'OPEN'): LinkedItem {
  return { issue, kind: 'pull_request', id, title: `PR ${id}`, state, detail: null, url: null, author: null, date: null };
}

const sampleEvaluation = (issue: string): Evaluation => ({
  verdict: 'needs_answer', reason: 'Selftest reason',
  evidence: [{ issue, text: 'a quoted line', source: { kind: 'comment', id: `comment:1@${T0}`, author: PERSON, date: T0 } }],
  tests: {
    permitted_purpose: { status: 'shown', quote: null },
    technological: { status: 'shown', quote: null },
    uncertainty: { status: 'missing', quote: null },
    experimentation: { status: 'not_applicable', quote: null },
  },
  issues: [{ key: issue, role: 'research', exclusionReason: null }],
  questions: [{ issue, test: 'uncertainty', text: `In ${issue}: what was unknown?` }],
  infoSought: [], dropped: [],
});

export const storeChecks: StoreCheck[] = [
  {
    name: 'ledger_numbers_from_1_per_epic_and_chains_prev_hash',
    async run(store) {
      const a = newEpic();
      const b = newEpic();
      const a1 = await store.appendLedger(row(a), at(0));
      const b1 = await store.appendLedger(row(b), at(0));
      const a2 = await store.appendLedger(row(a), at(1));
      same([a1.n, a2.n, b1.n], [1, 2, 1], 'n per epic');
      same([a1.prevHash, b1.prevHash], [GENESIS, GENESIS], 'first row of each chain points to GENESIS');
      check(a2.prevHash === a1.rowHash, 'second row prevHash must be the first row rowHash');
      for (const r of [a1, a2, b1]) {
        check(HEX64.test(r.contentHash) && HEX64.test(r.rowHash), `hashes must be 64 hex chars (row n=${r.n} of ${r.epic})`);
        check(typeof r.id === 'number', 'id must be a number');
      }
      check(a1.rowHash !== a2.rowHash, 'rowHash must differ between rows');
      same([a1.capturedAt, a2.capturedAt], [at(0), at(1)], 'capturedAt is the one passed in');
      const input = row(a, { kind: 'quote', text: 'Keeps every field', jiraDate: null, supersedes: a1.id });
      const a3 = await store.appendLedger(input, at(2));
      same({ epic: a3.epic, issue: a3.issue, kind: a3.kind, text: a3.text, author: a3.author, jiraDate: a3.jiraDate, sourceId: a3.sourceId, supersedes: a3.supersedes },
        input, 'appendLedger keeps the input fields');
    },
  },
  {
    name: 'ledger_concurrent_appends_get_distinct_n',
    async run(store) {
      const e = newEpic();
      const [x, y] = await Promise.all([store.appendLedger(row(e), at(0)), store.appendLedger(row(e), at(0))]);
      same([x.n, y.n].sort(), [1, 2], 'two appends at once get n 1 and 2');
      const [first, second] = x.n === 1 ? [x, y] : [y, x];
      check(second.prevHash === first.rowHash, 'the chain stays linked after concurrent appends');
      same((await store.findLedger({ epic: e })).map((r) => r.n), [1, 2], 'both rows are stored');
    },
  },
  {
    name: 'ledger_repeated_row_returns_first_and_adds_nothing',
    async run(store) {
      const e = newEpic();
      const input = row(e);
      const first = await store.appendLedger(input, at(0));
      const again = await store.appendLedger({ ...input, author: { key: 'selftest:other', name: 'Other' } }, at(5));
      same(again, first, 'same (epic, kind, sourceId, content) returns the first row');
      same((await store.findLedger({ epic: e })).length, 1, 'rows after repeating');
      const otherText = await store.appendLedger({ ...input, text: `${input.text} (edited)` }, at(6));
      same(otherText.n, 2, 'same sourceId with other content is a new row');
      const otherKind = await store.appendLedger({ ...input, kind: 'quote' }, at(7));
      same(otherKind.n, 3, 'same sourceId and content with another kind is a new row');
    },
  },
  {
    name: 'ledger_find_filters_and_keeps_capture_order',
    async run(store) {
      const e = newEpic();
      const r1 = await store.appendLedger(row(e, { issue: `${e}-A`, kind: 'answer' }), at(0));
      const r2 = await store.appendLedger(row(e, { issue: `${e}-B`, kind: 'quote' }), at(1));
      const r3 = await store.appendLedger(row(e, { issue: `${e}-A`, kind: 'quote' }), at(2));
      same((await store.findLedger({ epic: e })).map((r) => r.id), [r1.id, r2.id, r3.id], 'findLedger by epic, oldest first');
      same((await store.findLedger({ epic: e, limit: 2 })).map((r) => r.id), [r2.id, r3.id], 'limit keeps the latest rows, oldest first');
      same((await store.findLedger({ issue: `${e}-A` })).map((r) => r.id), [r1.id, r3.id], 'findLedger by issue');
      same((await store.findLedger({ epic: e, kind: 'quote' })).map((r) => r.id), [r2.id, r3.id], 'findLedger by kind');
      same((await store.findLedger({ sourceId: r2.sourceId })).map((r) => r.id), [r2.id], 'findLedger by sourceId');
      same((await store.ledgerCounts())[e], 3, 'ledgerCounts for the epic');
      same((await store.heads())[e], { n: 3, rowHash: r3.rowHash }, 'heads gives the last row of the chain');
    },
  },
  {
    name: 'ledger_rows_read_back_verify_with_chain',
    async run(store) {
      const e = newEpic();
      const r1 = await store.appendLedger(row(e, { jiraDate: '2026-01-15T10:20:30.123Z' }), at(0));
      const text = 'Tried 3: "cache", ñandú, ✓ and 🚚\nsecond line';
      await store.appendLedger(row(e, { kind: 'quote', text, jiraDate: null, supersedes: r1.id }), at(1, 30));
      await Promise.all([store.appendLedger(row(e), at(2)), store.appendLedger(row(e), at(2))]);
      const rows = await store.findLedger({ epic: e });
      same(rows.length, 4, 'rows read back');
      for (const r of rows) {
        check(typeof r.id === 'number' && typeof r.n === 'number', `id and n must come back as numbers (n=${String(r.n)}: ${typeof r.id}, ${typeof r.n})`);
        check(r.supersedes === null || typeof r.supersedes === 'number', `supersedes must come back as a number or null (n=${r.n}: ${typeof r.supersedes})`);
      }
      same([rows[0]!.jiraDate, rows[0]!.capturedAt, rows[1]!.jiraDate, rows[1]!.capturedAt, rows[1]!.text, rows[1]!.supersedes],
        ['2026-01-15T10:20:30.123Z', at(0), null, at(1, 30), text, r1.id], 'dates, text and supersedes come back exactly as written');
      const head = (await store.heads())[e];
      check(head !== undefined, 'heads must have the epic');
      const v = verifyChain(rows, [head]);
      if (!v.ok) fail(`verifyChain of the rows read back broke at n=${v.brokenAt}`);
    },
  },
  {
    name: 'lock_is_exclusive_until_16_minutes',
    async run(store) {
      const e = newEpic();
      check(await store.tryLockEpic(e, 't1', at(0)), 'first tryLockEpic must be true');
      check(!(await store.tryLockEpic(e, 't2', at(1))), 'second tryLockEpic must be false');
      check(!(await store.tryLockEpic(e, 't1', at(15, 59))), 'tryLockEpic at 15:59 must still be false, even with the same token');
      check(await store.tryLockEpic(e, 't2', at(16)), 'tryLockEpic must be true once the lock is 16 minutes old');
      check(!(await store.tryLockEpic(e, 't3', at(17))), 'the new lock must hold');
    },
  },
  {
    name: 'unlock_with_other_token_keeps_lock',
    async run(store) {
      const e = newEpic();
      check(await store.tryLockEpic(e, 'owner', at(0)), 'tryLockEpic must be true');
      same(await store.unlockEpic(e, 'intruder'), { dirty: false }, 'unlock with another token');
      check(!(await store.tryLockEpic(e, 'other', at(1))), 'the lock must still be held after a foreign unlock');
      await store.unlockEpic(e, 'owner');
      check(await store.tryLockEpic(e, 'other', at(2)), 'the owner unlock must release the lock');
    },
  },
  {
    name: 'unlock_reports_dirty_after_mark_dirty',
    async run(store) {
      const e = newEpic();
      check(await store.tryLockEpic(e, 'owner', at(0)), 'tryLockEpic must be true');
      same(await store.unlockEpic(e, 'owner'), { dirty: false }, 'unlock without markDirty');
      check(await store.tryLockEpic(e, 'owner2', at(1)), 'tryLockEpic must be true again');
      await store.markDirty(e);
      same(await store.unlockEpic(e, 'intruder'), { dirty: false }, 'a foreign unlock does not report nor clear dirty');
      same(await store.unlockEpic(e, 'owner2'), { dirty: true }, 'unlock after markDirty');
      check(await store.tryLockEpic(e, 'owner3', at(2)), 'tryLockEpic must be true again');
      same(await store.unlockEpic(e, 'owner3'), { dirty: false }, 'dirty is cleared by the unlock that reported it');
    },
  },
  {
    name: 'mark_queued_is_false_while_a_request_is_pending',
    async run(store) {
      const e = newEpic();
      check(await store.markQueued(e, at(0)), 'first markQueued must be true');
      check(!(await store.markQueued(e, at(1))), 'second markQueued must be false');
      check(!(await store.markQueued(e, at(4, 59))), 'markQueued at 4:59 must still be false');
      check(await store.markQueued(e, at(5)), 'markQueued must be true once the request is 5 minutes old');
      await store.clearQueued(e);
      check(await store.markQueued(e, at(6)), 'markQueued must be true after clearQueued');
      check(await store.tryLockEpic(e, 'owner', at(7)), 'tryLockEpic must be true');
      check(await store.markQueued(e, at(8)), 'taking the lock clears the pending request');
    },
  },
  {
    name: 'mark_queued_creates_the_component_in_queued',
    async run(store) {
      const e = newEpic();
      check((await store.getComponent(e)) === null, 'a new epic has no component');
      check(await store.markQueued(e, at(0)), 'markQueued must be true');
      const c = await store.getComponent(e);
      check(c !== null, 'markQueued must create the component');
      same({ epic: c.epic, projectKey: c.projectKey, isSample: c.isSample, verdict: c.verdict, claim: c.claim, state: c.state, latest: c.latest },
        { epic: e, projectKey: 'SELFTEST', isSample: false, verdict: null, claim: 'unconfirmed', state: 'queued', latest: null }, 'created component');
    },
  },
  {
    name: 'mark_queued_sets_only_the_state_to_queued',
    async run(store) {
      const e = newEpic();
      const before = component(e, {
        name: 'Kept name', verdict: 'needs_answer', latest: sampleEvaluation(`${e}-I1`), inputHash: 'h1', claim: 'confirmed',
        confirmedBy: PERSON, confirmedAt: at(0), confirmedInputHash: 'h1', state: 'idle',
      });
      await store.upsertComponent(before);
      check(await store.markQueued(e, at(0)), 'markQueued must be true');
      same(await store.getComponent(e), { ...before, state: 'queued' }, 'markQueued sets state queued and nothing else');
      const errored = { ...before, state: 'error' as const, lastError: 'boom' };
      await store.upsertComponent(errored);
      check(!(await store.markQueued(e, at(1))), 'markQueued must be false while the request is pending');
      same(await store.getComponent(e), errored, 'a markQueued that returns false changes nothing');
      check(await store.markQueued(e, at(5)), 'markQueued must be true once the request is 5 minutes old');
      same(await store.getComponent(e), { ...errored, state: 'queued' }, 'markQueued sets state queued and keeps lastError');
      const busy = newEpic();
      const evaluating = component(busy, { verdict: 'routine', inputHash: 'h2', state: 'evaluating' });
      await store.upsertComponent(evaluating);
      check(await store.markQueued(busy, at(0)), 'markQueued must be true');
      same(await store.getComponent(busy), evaluating, 'markQueued leaves an evaluating component as it is');
    },
  },
  {
    name: 'clear_queued_puts_back_the_state_mark_queued_replaced',
    async run(store) {
      const e = newEpic();
      const errored = component(e, { verdict: 'needs_answer', state: 'error', lastError: 'boom' });
      await store.upsertComponent(errored);
      check(await store.markQueued(e, at(0)), 'markQueued must be true');
      await store.clearQueued(e);
      same(await store.getComponent(e), errored, 'clearQueued after a failed push puts back the previous state');
      check(await store.markQueued(e, at(1)), 'markQueued must be true after clearQueued');
      check(await store.markQueued(e, at(6)), 'markQueued must be true once the request is 5 minutes old');
      await store.clearQueued(e);
      same((await store.getComponent(e))?.state, 'error', 'a second markQueued keeps the state from before the first one');
      const created = newEpic();
      check(await store.markQueued(created, at(0)), 'markQueued must be true');
      await store.clearQueued(created);
      same((await store.getComponent(created))?.state, 'idle', 'a component created by markQueued goes back to idle');
      const taken = newEpic();
      await store.upsertComponent(component(taken, { state: 'error' }));
      check(await store.markQueued(taken, at(0)), 'markQueued must be true');
      check(await store.tryLockEpic(taken, 'owner', at(0)), 'tryLockEpic must be true');
      await store.upsertComponent(component(taken, { state: 'queued' }));
      await store.clearQueued(taken);
      same((await store.getComponent(taken))?.state, 'queued', 'once the lock is taken, clearQueued has nothing to put back');
      const running = newEpic();
      await store.upsertComponent(component(running, { state: 'idle' }));
      check(await store.markQueued(running, at(0)), 'markQueued must be true');
      await store.upsertComponent(component(running, { state: 'evaluating' }));
      await store.clearQueued(running);
      same((await store.getComponent(running))?.state, 'evaluating', 'clearQueued only puts back a state that is still queued');
    },
  },
  {
    name: 'stalled_finds_pending_work_without_a_live_lock',
    async run(store) {
      const old = newEpic();
      const fresh = newEpic();
      const locked = newEpic();
      const answered = newEpic();
      const hung = newEpic();
      const quiet = newEpic();
      await store.markQueued(old, at(0));
      await store.markQueued(fresh, at(9));
      check(await store.tryLockEpic(locked, 'owner', at(0)), 'tryLockEpic must be true');
      await store.markDirty(locked);
      await store.addQuestion({ epic: answered, issue: `${answered}-I1`, test: 'uncertainty', text: 'Q?', status: 'answered', outcome: null, askedAt: at(0), askedOf: null, commentId: '1' });
      await store.upsertComponent(component(hung, { state: 'evaluating' }));
      check(await store.tryLockEpic(hung, 'owner', at(0)), 'tryLockEpic must be true');
      await store.upsertComponent(component(quiet, { state: 'idle' }));
      check(await store.tryLockEpic(quiet, 'owner', at(0)), 'tryLockEpic must be true');

      const at10 = new Set(await store.stalled(at(10)));
      check(at10.has(old), 'a request older than 5 minutes is stalled');
      check(!at10.has(fresh), 'a request younger than 5 minutes is not stalled');
      check(!at10.has(locked), 'a dirty epic with a live lock is not stalled');
      check(at10.has(answered), 'an epic with an answered question is stalled');
      check(!at10.has(hung), 'an evaluating epic with a live lock is not stalled');
      const at17 = new Set(await store.stalled(at(17)));
      check(at17.has(locked), 'a dirty epic whose lock expired is stalled');
      check(at17.has(hung), 'an evaluating epic whose lock expired is stalled');
      check(!at17.has(quiet), 'an idle epic with nothing pending is not stalled');
    },
  },
  {
    name: 'reserve_usage_caps_the_selftest_bucket_without_touching_eval',
    async run(store) {
      const day1 = '2026-01-01';
      const day2 = '2026-01-02';
      const before = await store.usageSummary(day1);
      const got1: string[] = [];
      for (let i = 0; i < 4; i++) got1.push(await store.reserveUsage(day1, 'selftest'));
      same(got1, ['ok', 'ok', 'ok', 'day'], 'selftest reservations on day 1 (3 per day)');
      const got2: string[] = [];
      for (let i = 0; i < 3; i++) got2.push(await store.reserveUsage(day2, 'selftest'));
      same(got2, ['ok', 'ok', 'total'], 'selftest reservations on day 2 (5 in total)');
      const after = await store.usageSummary(day1);
      same({ evalToday: after.evalToday, evalTotal: after.evalTotal, diagTotal: after.diagTotal },
        { evalToday: before.evalToday, evalTotal: before.evalTotal, diagTotal: before.diagTotal }, 'eval and diag counters');
    },
  },
  {
    name: 'reserve_op_is_fresh_only_once',
    async run(store) {
      const op = `selftest-op-${tag()}`;
      same(await store.reserveOp(op), { fresh: true }, 'first reserveOp');
      same(await store.reserveOp(op), { fresh: false, result: null }, 'second reserveOp before finishOp');
      await store.finishOp(op, { ledgerId: 42 });
      same(await store.reserveOp(op), { fresh: false, result: { ledgerId: 42 } }, 'reserveOp after finishOp');
    },
  },
  {
    name: 'create_job_once_returns_the_same_id_for_the_same_key',
    async run(store) {
      const key = `SELFTEST-${tag()}`;
      const first = await store.createJobOnce('seed', key, { step: 1 });
      check(first.created, 'first createJobOnce must create');
      const again = await store.createJobOnce('seed', key, { step: 2 });
      same(again, { id: first.id, created: false }, 'second createJobOnce with the same key');
      const otherKey = await store.createJobOnce('seed', `${key}-b`, null);
      check(otherKey.created && otherKey.id !== first.id, 'another key creates another job');
      const otherKind = await store.createJobOnce('hours', key, null);
      check(otherKind.created && otherKind.id !== first.id, 'the same key with another kind creates another job');
      same(await store.getJob(first.id), { id: first.id, kind: 'seed', key, status: 'queued', data: { step: 1 }, progress: '', error: null }, 'new job');
      await store.updateJob(first.id, { status: 'running', progress: 'Creating tickets (1 of 3)' });
      same(await store.getJob(first.id), { id: first.id, kind: 'seed', key, status: 'running', data: { step: 1 }, progress: 'Creating tickets (1 of 3)', error: null }, 'job after updateJob');
    },
  },
  {
    name: 'claim_job_item_is_true_only_once',
    async run(store) {
      const { id } = await store.createJobOnce('regression', `SELFTEST-${tag()}`, null);
      const { id: other } = await store.createJobOnce('regression', `SELFTEST-${tag()}`, null);
      check(await store.claimJobItem(id, 0), 'first claim must be true');
      check(!(await store.claimJobItem(id, 0)), 'second claim must be false');
      check(await store.claimJobItem(id, 1), 'another item must be claimable');
      check(await store.claimJobItem(other, 0), 'the same item of another job must be claimable');
      await store.saveJobItem(id, 1, { verdict: 'routine' });
      await store.saveJobItem(id, 0, { verdict: 'needs_answer' });
      await store.saveJobItem(id, 1, { verdict: 'proof_on_file' });
      check(await store.claimJobItem(id, 2), 'item 2 must be claimable');
      same(await store.listJobItems(id), [{ item: 0, result: { verdict: 'needs_answer' } }, { item: 1, result: { verdict: 'proof_on_file' } }],
        'listJobItems gives saved items in item order, last save wins, claimed-only items left out');
    },
  },
  {
    name: 'upsert_links_never_deletes',
    async run(store) {
      const epic = newEpic();
      const other = newEpic();
      const issue = `${epic}-I1`;
      const issue2 = `${epic}-I2`;
      same(await store.upsertLinks(epic, issue, [link(issue, 'a'), link(issue, 'b')]), [link(issue, 'a'), link(issue, 'b')], 'first upsert returns both');
      same(await store.upsertLinks(epic, issue, [link(issue, 'b', 'MERGED')]), [], 'an upsert without a returns nothing new');
      same(await store.upsertLinks(epic, issue, [link(issue, 'a'), link(issue, 'c')]), [link(issue, 'c')], 'a was kept: only c is new');
      same(await store.upsertLinks(epic, issue, []), [], 'an empty upsert returns nothing');
      same(await store.upsertLinks(epic, issue2, [link(issue2, 'a')]), [link(issue2, 'a')], 'the same id on another issue is new');
      const byIssue = (items: LinkedItem[]) => items.map((l) => [l.issue, l.id, l.state]).sort((x, y) => canon(x).localeCompare(canon(y)));
      same(byIssue(await store.getLinks(epic)), [[issue, 'a', 'OPEN'], [issue, 'b', 'MERGED'], [issue, 'c', 'OPEN'], [issue2, 'a', 'OPEN']],
        'getLinks gives every link of the epic, with its latest fields');
      same(await store.getLinks(other), [], 'getLinks of another epic');
      same(await store.upsertLinks(other, issue, [link(issue, 'a')]), [link(issue, 'a')], 'the same link under another epic is new there');
      same((await store.getLinks(other)).map((l) => l.id), ['a'], 'getLinks of the other epic after its upsert');
      same((await store.getLinks(epic)).length, 4, 'the first epic keeps its links');
    },
  },
  {
    name: 'replace_hours_touches_only_that_epic',
    async run(store) {
      const e1 = newEpic();
      const e2 = newEpic();
      const sample = newEpic();
      await store.upsertComponent(component(e1));
      await store.upsertComponent(component(e2));
      await store.upsertComponent(component(sample, { isSample: true }));
      await store.replaceHours(e1, [hours(e1, 'w1', '2026-03-01T10:00:00.000Z', 3600), hours(e1, 'w2', '2026-03-02T10:00:00.000Z', 7200)]);
      await store.replaceHours(e2, [hours(e2, 'w3', '2026-03-03T10:00:00.000Z', 1800), hours(e2, 'w4', '2025-12-31T23:59:59.000Z', 600)]);
      await store.replaceHours(sample, [hours(sample, 'w5', '2026-03-04T10:00:00.000Z', 900)]);
      await store.replaceHours(e1, [hours(e1, 'w6', '2026-04-01T10:00:00.000Z', 5400)]);
      const mine = (rows: HoursRow[]) => rows.filter((h) => [e1, e2, sample].includes(h.epic)).map((h) => h.worklogId).sort();
      same(mine(await store.listHours(2026, 'real')), ['w3', 'w6'], 'real hours of 2026 after replacing e1');
      same(mine(await store.listHours(2025, 'real')), ['w4'], 'real hours of 2025');
      same(mine(await store.listHours(2026, 'sample')), ['w5'], 'sample hours of 2026');
      await store.replaceHours(e1, []);
      same(mine(await store.listHours(2026, 'real')), ['w3'], 'replacing with nothing clears only that epic');
    },
  },
  {
    name: 'components_round_trip_and_split_by_mode',
    async run(store) {
      const real = newEpic();
      const sample = newEpic();
      const issue = `${real}-I1`;
      const full = component(real, {
        name: 'Route planner', type49d: 'Product', software49e: 'IUS', verdict: 'needs_answer', latest: sampleEvaluation(issue),
        inputHash: 'abc', truncated: true, claim: 'confirmed', confirmedBy: PERSON, confirmedAt: at(3), confirmedInputHash: 'abc',
        infoSoughtApproved: 'Whether X works', state: 'error', lastError: 'boom',
      });
      await store.upsertComponent(full);
      await store.upsertComponent(component(sample, { isSample: true }));
      same(await store.getComponent(real), full, 'component round trip');
      const changed = { ...full, claim: 'withdrawn' as const, withdrawnReason: 'Not R&D', state: 'idle' as const, lastError: null };
      await store.upsertComponent(changed);
      same(await store.getComponent(real), changed, 'upsertComponent replaces the component');
      const realKeys = (await store.listComponents('real')).map((c) => c.epic);
      const sampleKeys = (await store.listComponents('sample')).map((c) => c.epic);
      check(realKeys.includes(real) && !realKeys.includes(sample), 'listComponents(real) has only real epics');
      check(sampleKeys.includes(sample) && !sampleKeys.includes(real), 'listComponents(sample) has only sample epics');
    },
  },
  {
    name: 'evaluations_and_questions_round_trip',
    async run(store) {
      const e = newEpic();
      const issue = `${e}-I1`;
      const ev = sampleEvaluation(issue);
      const id1 = await store.addEvaluation({ epic: e, at: at(0), model: 'm', reason: 'manual', inputHash: 'h1', evaluation: ev, inputTokens: 10, outputTokens: 5 });
      const id2 = await store.addEvaluation({ epic: e, at: at(1), model: 'm', reason: 'event', inputHash: 'h2', evaluation: ev, inputTokens: 10, outputTokens: 5 });
      check(typeof id1 === 'number' && id2 > id1, 'addEvaluation returns growing ids');
      const asker: Person = { key: 'selftest:kim', name: 'Kim' };
      const q1 = await store.addQuestion({ epic: e, issue, test: 'uncertainty', text: 'Q1?', status: 'open', outcome: null, askedAt: at(0), askedOf: asker, commentId: null });
      const q2 = await store.addQuestion({ epic: e, issue: `${e}-I2`, test: 'experimentation', text: 'Q2?', status: 'open', outcome: null, askedAt: at(1), askedOf: null, commentId: null });
      check(q2 > q1, 'addQuestion returns growing ids');
      same(await store.questions({ epic: e }), [
        { id: q1, epic: e, issue, test: 'uncertainty', text: 'Q1?', status: 'open', outcome: null, askedAt: at(0), askedOf: asker, commentId: null },
        { id: q2, epic: e, issue: `${e}-I2`, test: 'experimentation', text: 'Q2?', status: 'open', outcome: null, askedAt: at(1), askedOf: null, commentId: null },
      ], 'questions by epic, oldest first');
      await store.updateQuestion(q1, { status: 'answered', commentId: '10001' });
      same((await store.questions({ issue, status: 'answered' })).map((q) => [q.id, q.commentId]), [[q1, '10001']], 'questions by issue and status after updateQuestion');
      same((await store.questions({ epic: e, status: 'open' })).map((q) => q.id), [q2], 'questions by status');
      same((await store.questions({ askedOfKey: asker.key })).map((q) => q.id).filter((id) => id === q1), [q1], 'questions by askedOfKey');
    },
  },
  {
    name: 'frozen_tables_round_trip_and_keep_their_heads',
    async run(store) {
      const e = newEpic();
      const r = await store.appendLedger(row(e), at(0));
      const year = 1900 + Math.floor(Math.random() * 50);
      const table: SectionGTable = {
        fiscalYear: year, mode: 'real', rows: [], aggregate: null,
        total: { hours: 0, researchCents: null, supervisionCents: null, supportCents: null, totalCents: null },
        reportedPct: null, backedCents: null, waitingCents: null, notClaimed: [], missingRates: [],
      };
      const f: Omit<FrozenTable, 'id'> = {
        fiscalYear: year, mode: 'real', at: at(0), by: PERSON, entity: { name: 'Selftest Inc', ein: '00-0000000', businessCode: '541511' },
        table, heads: { [e]: { n: r.n, rowHash: r.rowHash } }, sha256: 'a'.repeat(64),
      };
      const id1 = await store.saveFrozen(f);
      const id2 = await store.saveFrozen({ ...f, at: at(1), sha256: 'b'.repeat(64) });
      check(id2 > id1, 'saveFrozen returns growing ids');
      same(await store.getFrozen(id1), { ...f, id: id1 }, 'getFrozen round trip');
      same((await store.latestFrozen(year, 'real'))?.id, id2, 'latestFrozen gives the newest table of that year and mode');
      check((await store.latestFrozen(year, 'sample')) === null, 'latestFrozen of another mode is null');
      same((await store.frozenHeads())[e], [{ n: r.n, rowHash: r.rowHash }, { n: r.n, rowHash: r.rowHash }], 'frozenHeads keeps one head per frozen table');
    },
  },
];
