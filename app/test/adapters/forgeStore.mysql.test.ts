// The Forge SQL adapter against a real MySQL 8, through the `@forge/sql` stand-in.
// It is skipped only if there is no MySQL on port 33306, so `npm test` stays green on any machine:
//   docker run -d --name codegeist-mysql-test -e MYSQL_ROOT_PASSWORD=test -e MYSQL_DATABASE=app -p 33306:3306 mysql:8
// Each group uses a new database. Everything runs twice: with UPDATEs that count found rows and with UPDATEs that count
// changed rows, because Forge does not say which of the two it uses.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@forge/sql', () => import('./forgeSqlOverMysql'));

import { closeAll, mysqlIsUp, rawQuery, sql as substituteSql, useFreshDatabase } from './forgeSqlOverMysql';
import { makeForgeStore, type SqlClient, type SqlParam } from '../../src/adapters/forge/store';
import { MIGRATIONS, runMigrations } from '../../src/adapters/forge/migrations';
import { runStoreSelfTest } from '../../src/adapters/forge/selfTest';
import { storeChecks } from '../../src/selftest/storeChecks';
import { verifyChain } from '../../src/core/ledger/chain';
import { LIMITS } from '../../src/app/evaluateEpic';
import type { StorePort } from '../../src/ports';
import type { Component, HoursRow, LedgerInput, LinkedItem, Person, Rate } from '../../src/core/types';

const up = await mysqlIsUp();
const T0 = '2026-03-01T00:00:00.000Z';
const ana: Person = { key: 'acc-ana', name: 'Ana' };
let seq = 0;
const uniq = (p = 'T'): string => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;
const ledgerInput = (epic: string, over: Partial<LedgerInput> = {}): LedgerInput => ({
  epic, issue: `${epic}-2`, kind: 'answer', text: `text ${uniq()}`, author: ana, jiraDate: T0, sourceId: `comment:${uniq()}@${T0}`, supersedes: null, ...over,
});
const component = (epic: string, over: Partial<Component> = {}): Component => ({
  epic, projectKey: epic.split('-')[0]!, name: epic, isSample: false, type49d: 'All Others', software49e: null,
  verdict: null, latest: null, inputHash: null, truncated: false, claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null,
  confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null, state: 'idle', lastError: null, ...over,
});
const link = (issue: string, id: string, state = 'OPEN'): LinkedItem =>
  ({ issue, kind: 'pull_request', id, title: `PR ${id}`, state, detail: null, url: null, author: null, date: null });

afterAll(async () => { await closeAll(); });

/**
 * A store whose client signals before and after each statement, to force an interleaving: what the
 * hook does runs between two statements of the method, with another store (without a hook)
 */
interface Hooks { before?(q: string): Promise<void> | void; after?(q: string, rows: unknown): Promise<void> | void }
function hookedStore(hooks: Hooks): StorePort {
  const client: SqlClient = {
    prepare<T>(q: string) {
      return {
        bindParams: (...args: SqlParam[]) => ({
          async execute() {
            await hooks.before?.(q);
            const r = await substituteSql.prepare<T>(q).bindParams(...args).execute();
            await hooks.after?.(q, r.rows);
            return r;
          },
        }),
      };
    },
  };
  return makeForgeStore(client);
}
const affected = (rows: unknown): number => (rows as { affectedRows?: number }).affectedRows ?? -1;

for (const foundRows of [true, false]) {
  describe.skipIf(!up)(`Forge SQL store on MySQL 8 (UPDATE counts ${foundRows ? 'found' : 'changed'} rows)`, () => {
    let store: StorePort;
    beforeAll(async () => {
      await useFreshDatabase({ foundRows });
      await runMigrations();
      store = makeForgeStore();
    });

    describe('migrations', () => {
      it('create every table the adapter uses', async () => {
        const tables = (await rawQuery('SHOW TABLES') as Record<string, string>[]).map((r) => Object.values(r)[0]).sort();
        expect(tables).toEqual(['__migrations', 'component', 'epic_lock', 'evaluation', 'frozen', 'hours', 'hours_batch', 'hours_current', 'job', 'job_item',
          'ledger', 'link', 'op', 'question', 'rate', 'setting', 'token_day', 'usage_bucket', 'usage_day'].sort());
      });
      it('run again without applying anything twice', async () => {
        await runMigrations();
        const names = (await rawQuery('SELECT name FROM __migrations ORDER BY id') as { name: string }[]).map((r) => r.name);
        expect(names).toEqual(MIGRATIONS.map(([name]) => name));
      });
      it('make text comparisons exact (binary collation), even if the database default ignores case', async () => {
        const rows = await rawQuery("SELECT TABLE_NAME, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '__migrations'") as { TABLE_NAME: string; TABLE_COLLATION: string }[];
        for (const r of rows) expect(`${r.TABLE_NAME}:${r.TABLE_COLLATION}`).toBe(`${r.TABLE_NAME}:utf8mb4_bin`);
      });
    });

    describe('storeChecks, all of them in sequence on one database, as the selftest resolver runs them', () => {
      for (const c of storeChecks) it(c.name, async () => { await c.run(store); });
    });

    describe('what happens at once', () => {
      // With 6 at once, each one collides at most 5 times (each collision is a row from another that already landed): fits in the 5 retries
      it('six appends to one epic at once get n 1 to 6 and a chain that verifies', async () => {
        const e = uniq('CONC-');
        await Promise.all(Array.from({ length: 6 }, () => store.appendLedger(ledgerInput(e), T0)));
        const rows = await store.findLedger({ epic: e });
        expect(rows.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6]);
        const head = (await store.heads())[e]!;
        expect(verifyChain(rows, [head])).toEqual({ ok: true });
      });
      it('the same row appended eight times at once is stored once', async () => {
        const e = uniq('CONC-');
        const input = ledgerInput(e);
        const got = await Promise.all(Array.from({ length: 8 }, () => store.appendLedger(input, T0)));
        expect(new Set(got.map((r) => r.id)).size).toBe(1);
        expect((await store.findLedger({ epic: e })).length).toBe(1);
      });
      it('appends to different epics at once get distinct ids, and later appends get larger ids in capture order', async () => {
        const epics = Array.from({ length: 6 }, () => uniq('CONC-'));
        const together = await Promise.all(epics.map((e) => store.appendLedger(ledgerInput(e), T0)));
        expect(new Set(together.map((r) => r.id)).size).toBe(6);
        const issue = uniq('ISSUE-');
        const later: number[] = [];
        for (const e of [epics[3]!, epics[0]!, epics[5]!, epics[1]!]) later.push((await store.appendLedger(ledgerInput(e, { issue }), T0)).id);
        expect(later[0]!).toBeGreaterThan(Math.max(...together.map((r) => r.id)));
        expect([...later].sort((a, b) => a - b)).toEqual(later);
        expect((await store.findLedger({ issue })).map((r) => r.id)).toEqual(later);
      });
      it('only one of six tryLockEpic at once wins', async () => {
        const e = uniq('CONC-');
        const got = await Promise.all(Array.from({ length: 6 }, (_, i) => store.tryLockEpic(e, `t${i}`, T0)));
        expect(got.filter(Boolean).length).toBe(1);
      });
      it('only one of six tryLockEpic at once wins over an expired lock', async () => {
        const e = uniq('CONC-');
        expect(await store.tryLockEpic(e, 'old', '2026-03-01T00:00:00.000Z')).toBe(true);
        const got = await Promise.all(Array.from({ length: 6 }, (_, i) => store.tryLockEpic(e, `t${i}`, '2026-03-01T00:20:00.000Z')));
        expect(got.filter(Boolean).length).toBe(1);
      });
      it('only one of six markQueued at once is true, for a new epic and for an old request', async () => {
        const e = uniq('CONC-');
        expect((await Promise.all(Array.from({ length: 6 }, () => store.markQueued(e, T0)))).filter(Boolean).length).toBe(1);
        expect((await Promise.all(Array.from({ length: 6 }, () => store.markQueued(e, '2026-03-01T00:06:00.000Z')))).filter(Boolean).length).toBe(1);
        expect((await store.getComponent(e))?.state).toBe('queued');
      });
      it('a markDirty racing an unlock is never lost', async () => {
        for (let i = 0; i < 15; i++) {
          const e = uniq('CONC-');
          expect(await store.tryLockEpic(e, 'owner', T0)).toBe(true);
          const [, unlocked] = await Promise.all([store.markDirty(e), store.unlockEpic(e, 'owner')]);
          expect(await store.tryLockEpic(e, 'next', T0)).toBe(true);
          const later = await store.unlockEpic(e, 'next');
          expect([unlocked.dirty, later.dirty].filter(Boolean).length).toBe(1);
        }
      });
      it('reserveUsage at once never passes the daily cap', async () => {
        const day = '2026-03-01';
        const cap = LIMITS.eval.perDay;
        const got = await Promise.all(Array.from({ length: cap + 5 }, () => store.reserveUsage(day, 'eval')));
        expect(got.filter((g) => g === 'ok').length).toBe(cap);
        expect(got.filter((g) => g === 'day').length).toBe(5);
        expect((await store.usageSummary(day)).evalToday).toBe(cap);
      });
      it('createJobOnce, claimJobItem and reserveOp at once each let exactly one through', async () => {
        const key = uniq('JOB-');
        const jobs = await Promise.all(Array.from({ length: 6 }, () => store.createJobOnce('hours', key, { k: 1 })));
        expect(jobs.filter((j) => j.created).length).toBe(1);
        expect(new Set(jobs.map((j) => j.id)).size).toBe(1);
        const claims = await Promise.all(Array.from({ length: 6 }, () => store.claimJobItem(jobs[0]!.id, 3)));
        expect(claims.filter(Boolean).length).toBe(1);
        const op = uniq('op-');
        const ops = await Promise.all(Array.from({ length: 6 }, () => store.reserveOp(op)));
        expect(ops.filter((o) => o.fresh).length).toBe(1);
      });
      it('the same link upserted at once is new only once', async () => {
        const e = uniq('CONC-');
        const got = await Promise.all(Array.from({ length: 6 }, () => store.upsertLinks(e, `${e}-2`, [link(`${e}-2`, 'pr-1')])));
        expect(got.flat().length).toBe(1);
        expect((await store.getLinks(e)).length).toBe(1);
      });
      it('two replaceHours at once leave one of the two sets whole', async () => {
        const e = uniq('CONC-');
        await store.upsertComponent(component(e));
        const set = (p: string, n: number): HoursRow[] => Array.from({ length: n }, (_, i) =>
          ({ epic: e, issue: `${e}-2`, worklogId: `${p}${i}`, person: ana, started: '2026-04-01T10:00:00.000Z', seconds: 60 }));
        await Promise.all([store.replaceHours(e, set('a', 30)), store.replaceHours(e, set('b', 40))]);
        const ids = (await store.listHours(2026, 'real')).filter((h) => h.epic === e).map((h) => h.worklogId);
        expect([30, 40]).toContain(ids.length);
        expect(new Set(ids.map((id) => id[0])).size).toBe(1);
      });
    });

    describe('fixes from the review (2026-12-08)', () => {
      it('1. a late reservation for a full day is refused after another day started, and each day keeps its count', async () => {
        const d1 = '2026-03-10';
        const d2 = '2026-03-11';
        for (let i = 0; i < LIMITS.eval.perDay; i++) expect(await store.reserveUsage(d1, 'eval')).toBe('ok');
        expect(await store.reserveUsage(d2, 'eval')).toBe('ok');
        expect(await store.reserveUsage(d1, 'eval')).toBe('day');
        expect((await store.usageSummary(d1)).evalToday).toBe(LIMITS.eval.perDay);
        expect((await store.usageSummary(d2)).evalToday).toBe(1);
      });
      it('3. a lone UTF-16 surrogate is stored as what was hashed, so the chain verifies when read back', async () => {
        const e = uniq('UTF-');
        const got = await store.appendLedger(ledgerInput(e, { text: 'a\uD800b', author: { key: 'acc-x', name: 'N\uDC00' } }), T0);
        expect(got.text).toBe('a\uFFFDb');
        expect(got.author.name).toBe('N\uFFFD');
        const rows = await store.findLedger({ epic: e });
        expect(rows).toEqual([got]);
        expect(verifyChain(rows, [(await store.heads())[e]!])).toEqual({ ok: true });
      });
      it('5. a later replaceHours wins even if its clock runs behind', async () => {
        const e = uniq('HRS-');
        await store.upsertComponent(component(e));
        const row = (id: string): HoursRow => ({ epic: e, issue: `${e}-2`, worklogId: id, person: ana, started: '2026-04-01T10:00:00.000Z', seconds: 60 });
        await store.replaceHours(e, [row('first')]);
        const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
        try {
          await store.replaceHours(e, [row('second')]);
        } finally {
          spy.mockRestore();
        }
        expect((await store.listHours(2026, 'real')).filter((h) => h.epic === e).map((h) => h.worklogId)).toEqual(['second']);
      });
      it('7. markQueued still marks the request when the component appears between its UPDATE and its INSERT', async () => {
        const e = uniq('MQ-');
        let fired = false;
        const a = hookedStore({ async before(q) { if (!fired && q.startsWith('INSERT INTO component')) { fired = true; await store.upsertComponent(component(e)); } } });
        expect(await a.markQueued(e, T0)).toBe(true);
        expect(fired).toBe(true);
        expect((await store.getComponent(e))?.state).toBe('queued');
        expect(await store.markQueued(e, '2026-03-01T00:01:00.000Z')).toBe(false);
      });
      it('8. a clearQueued right after another delivery took the lock has no request left to undo', async () => {
        const e = uniq('LK-');
        await store.upsertComponent(component(e, { state: 'error', lastError: 'boom' }));
        expect(await store.tryLockEpic(e, 'setup', T0)).toBe(true);
        await store.unlockEpic(e, 'setup');
        expect(await store.markQueued(e, T0)).toBe(true);
        let fired = false;
        const a = hookedStore({
          async after(q, rows) {
            if (!fired && q.startsWith('UPDATE epic_lock') && affected(rows) > 0) {
              fired = true;
              expect(await store.tryLockEpic(e, 'other', T0)).toBe(false);
              await store.clearQueued(e);
            }
          },
        });
        expect(await a.tryLockEpic(e, 'owner', T0)).toBe(true);
        expect(fired).toBe(true);
        expect((await store.getComponent(e))?.state).toBe('queued');
        expect(await store.markQueued(e, '2026-03-01T00:01:00.000Z')).toBe(true);
      });
      it('9. the first reservation of a group is not refused because another one created the counter first', async () => {
        const day = '2026-03-12';
        let fired = false;
        const a = hookedStore({
          async after(q, rows) {
            if (!fired && q.startsWith('UPDATE usage_bucket') && affected(rows) === 0) { fired = true; expect(await store.reserveUsage(day, 'diag')).toBe('ok'); }
          },
        });
        expect(await a.reserveUsage(day, 'diag')).toBe('ok');
        expect(fired).toBe(true);
        expect((await store.usageSummary(day)).diagTotal).toBe(2);
      });
      it('11. replaceHours does not throw when only the cleanup of old batches fails, and the next one cleans them', async () => {
        const e = uniq('HRS-');
        await store.upsertComponent(component(e));
        const row = (id: string): HoursRow => ({ epic: e, issue: `${e}-2`, worklogId: id, person: ana, started: '2026-04-01T10:00:00.000Z', seconds: 60 });
        await store.replaceHours(e, [row('a1'), row('a2')]);
        const failing = hookedStore({ before(q) { if (q.startsWith('DELETE FROM hours')) throw new Error('cleanup failed'); } });
        await failing.replaceHours(e, [row('b1')]);
        expect((await store.listHours(2026, 'real')).filter((h) => h.epic === e).map((h) => h.worklogId)).toEqual(['b1']);
        await store.replaceHours(e, [row('c1')]);
        expect(await rawQuery('SELECT worklog_id FROM hours WHERE epic = ?', [e])).toEqual([{ worklog_id: 'c1' }]);
      });
      it('12. appendLedger gives up after 12 retries when it keeps colliding', async () => {
        const e = uniq('RT-');
        let inserts = 0;
        const a = hookedStore({ async before(q) { if (q.startsWith('INSERT INTO ledger')) { inserts++; await store.appendLedger(ledgerInput(e), T0); } } });
        await expect(a.appendLedger(ledgerInput(e), T0)).rejects.toThrow(/too many writes/);
        expect(inserts).toBe(13);
      });
      it('16. findLedger takes any limit: huge, infinite or not a number', async () => {
        const e = uniq('LIM-');
        for (let i = 0; i < 3; i++) await store.appendLedger(ledgerInput(e), T0);
        expect((await store.findLedger({ epic: e, limit: 1e21 })).length).toBe(3);
        expect((await store.findLedger({ epic: e, limit: Infinity })).length).toBe(3);
        expect((await store.findLedger({ epic: e, limit: NaN })).length).toBe(3);
        expect((await store.findLedger({ epic: e, limit: -Infinity })).length).toBe(0);
        expect((await store.findLedger({ epic: e, limit: 2 })).map((r) => r.n)).toEqual([2, 3]);
      });
    });

    describe('values come back exactly as written', () => {
      it('settings start empty, merge patches and ignore undefined', async () => {
        expect(await store.getSettings()).toEqual({ fiscalYear: null, entityName: '', ein: '', businessCode: '', activeProjects: [], financeAccountIds: [] });
        await store.saveSettings({ fiscalYear: 2026, activeProjects: ['PW', 'ACME'] });
        await store.saveSettings({ entityName: 'Parcelwise Inc', fiscalYear: undefined });
        expect(await store.getSettings()).toEqual({ fiscalYear: 2026, entityName: 'Parcelwise Inc', ein: '', businessCode: '', activeProjects: ['PW', 'ACME'], financeAccountIds: [] });
        await store.saveSettings({ fiscalYear: null });
        expect((await store.getSettings()).fiscalYear).toBeNull();
      });
      it('rates are listed by person and upsert replaces', async () => {
        const r1: Rate = { person: 'acc-b', name: 'Bo', hourlyCostCents: 9000, rateClass: 'research' };
        const r2: Rate = { person: 'acc-a', name: 'Al', hourlyCostCents: 12_000_00, rateClass: 'supervision' };
        await store.upsertRates([r1, r2]);
        await store.upsertRates([{ ...r1, hourlyCostCents: 9500, rateClass: 'support' }]);
        expect(await store.listRates()).toEqual([r2, { ...r1, hourlyCostCents: 9500, rateClass: 'support' }]);
      });
      it('listHours uses the UTC year of started and gives started back unchanged', async () => {
        const e = uniq('HRS-');
        await store.upsertComponent(component(e));
        const late = '2026-01-01T02:00:00.000+05:00';   // 2025-12-31T21:00Z
        await store.replaceHours(e, [{ epic: e, issue: `${e}-2`, worklogId: 'w1', person: ana, started: late, seconds: 3600 }]);
        expect((await store.listHours(2025, 'real')).filter((h) => h.epic === e)).toEqual([{ epic: e, issue: `${e}-2`, worklogId: 'w1', person: ana, started: late, seconds: 3600 }]);
        expect((await store.listHours(2026, 'real')).filter((h) => h.epic === e)).toEqual([]);
      });
      it('usageSummary and ledgerCounts give numbers, not text', async () => {
        await store.addTokens('2026-03-02', 1200, 300);
        await store.addTokens('2026-03-03', 1, 2);
        const u = await store.usageSummary('2026-03-02');
        for (const v of Object.values(u)) expect(typeof v).toBe('number');
        expect(u.inputTokens).toBeGreaterThanOrEqual(1201);
        for (const v of Object.values(await store.ledgerCounts())) expect(typeof v).toBe('number');
      });
      it('keeps ids and source ids that differ only in case apart', async () => {
        const e = uniq('CASE-');
        const a = await store.appendLedger(ledgerInput(e, { sourceId: 'comment:Ab@x', text: 'same' }), T0);
        const b = await store.appendLedger(ledgerInput(e, { sourceId: 'comment:ab@x', text: 'same' }), T0);
        expect(b.id).not.toBe(a.id);
        expect(await store.upsertLinks(e, `${e}-2`, [link(`${e}-2`, 'x'), link(`${e}-2`, 'X')])).toHaveLength(2);
      });
      it('keeps link ids longer than an index allows', async () => {
        const e = uniq('LNK-');
        const long = `ari:cloud:graph::pull-request/${'z'.repeat(900)}`;
        expect(await store.upsertLinks(e, `${e}-2`, [link(`${e}-2`, long)])).toHaveLength(1);
        expect(await store.upsertLinks(e, `${e}-2`, [link(`${e}-2`, long, 'MERGED')])).toHaveLength(0);
        expect((await store.getLinks(e)).map((l) => [l.id, l.state])).toEqual([[long, 'MERGED']]);
      });
      it('refuses a key that does not fit instead of cutting it', async () => {
        await expect(store.appendLedger(ledgerInput('E'.repeat(101)), T0)).rejects.toThrow(/epic.*100/);
        await expect(store.reserveOp('o'.repeat(300))).rejects.toThrow(/opId.*255/);
      });
      it('missing rows read as null or empty', async () => {
        expect(await store.getComponent(uniq('NONE-'))).toBeNull();
        expect(await store.getJob(987654)).toBeNull();
        expect(await store.getFrozen(987654)).toBeNull();
        expect(await store.latestFrozen(1800, 'real')).toBeNull();
        expect(await store.findLedger({ epic: uniq('NONE-') })).toEqual([]);
        expect(await store.findLedger({ epic: uniq('NONE-'), limit: 0 })).toEqual([]);
        expect(await store.listJobItems(987654)).toEqual([]);
        await store.updateQuestion(987654, { status: 'closed' });
        await store.updateJob(987654, { status: 'done' });
      });
      it('updateQuestion and updateJob change only what the patch names', async () => {
        const e = uniq('UPD-');
        const id = await store.addQuestion({ epic: e, issue: `${e}-2`, test: 'uncertainty', text: 'Q?', status: 'open', outcome: null, askedAt: T0, askedOf: null, commentId: null });
        await store.updateQuestion(id, { askedOf: ana, outcome: 'resolved', status: 'closed' });
        expect(await store.questions({ epic: e })).toEqual([{ id, epic: e, issue: `${e}-2`, test: 'uncertainty', text: 'Q?', status: 'closed', outcome: 'resolved', askedAt: T0, askedOf: ana, commentId: null }]);
        const job = await store.createJobOnce('seed', uniq('K-'), null);
        await store.updateJob(job.id, { error: 'Could not create', status: 'failed', data: { done: [1, 2] } });
        expect(await store.getJob(job.id)).toMatchObject({ id: job.id, kind: 'seed', status: 'failed', progress: '', error: 'Could not create', data: { done: [1, 2] } });
      });
    });

    describe('runStoreSelfTest', () => {
      it('passes every check on a fresh database and says once that the usage caps were already checked', async () => {
        const { stats: s } = await useFreshDatabase({ foundRows });
        await runMigrations();
        const fresh = makeForgeStore();
        const before = s.statements;
        const t = Date.now();
        const first = await runStoreSelfTest(fresh);
        console.info(`one selftest run: ${s.statements - before} statements, ${Date.now() - t} ms on local MySQL`);
        expect(first.filter((r) => !r.ok)).toEqual([]);
        expect(first.map((r) => r.name)).toEqual(storeChecks.map((c) => c.name));
        expect(first.every((r) => r.note === undefined)).toBe(true);
        expect((await fresh.stalled(new Date().toISOString())).filter((e) => e.startsWith('SELFTEST-'))).toEqual([]);
        const second = await runStoreSelfTest(fresh);
        expect(second.filter((r) => !r.ok)).toEqual([]);
        const usage = second.find((r) => r.name === 'reserve_usage_caps_the_selftest_bucket_without_touching_eval');
        expect(usage?.note).toMatch(/already checked/i);
      });
      it('reports a failing check with its message instead of throwing', async () => {
        const broken = { name: 'always_fails', async run() { throw new Error('boom'); } };
        expect(await runStoreSelfTest(store, [broken])).toEqual([{ name: 'always_fails', ok: false, error: 'boom' }]);
      });
    });

  });
}
