// runStoreSelfTest over the in-memory double: runs on any machine. Against MySQL it is tested by
// forgeStore.mysql.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALREADY_CHECKED, NOT_FINISHED, NOT_RUN, runStoreSelfTest } from '../../src/adapters/forge/selfTest';
import { storeChecks, type StoreCheck } from '../../src/selftest/storeChecks';
import { FakeStore } from '../fakes/store';

const USAGE = 'reserve_usage_caps_the_selftest_bucket_without_touching_eval';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('runStoreSelfTest', () => {
  it('passes every check on a new store, in the order of storeChecks', async () => {
    const got = await runStoreSelfTest(new FakeStore());
    expect(got).toEqual(storeChecks.map((c) => ({ name: c.name, ok: true })));
  });

  it('reports the usage check as already checked on a second run, since the selftest group is spent', async () => {
    const store = new FakeStore();
    await runStoreSelfTest(store);
    const second = await runStoreSelfTest(store);
    expect(second.find((r) => r.name === USAGE)).toEqual({ name: USAGE, ok: true, note: ALREADY_CHECKED });
    expect(second.filter((r) => r.name !== USAGE).every((r) => r.ok && r.note === undefined)).toBe(true);
  });

  it('fails the usage check on a store whose first selftest reservation is denied and that never passed it', async () => {
    const store = new FakeStore();
    store.reserveUsage = async () => 'day';
    const got = await runStoreSelfTest(store, storeChecks.filter((c) => c.name === USAGE));
    expect(got[0]).toMatchObject({ name: USAGE, ok: false });
    expect(got[0]?.note).toBeUndefined();
  });

  it('fails the usage check when the selftest group was spent by something other than a passing run', async () => {
    const store = new FakeStore();
    for (let i = 0; i < 5; i++) await store.reserveUsage(`2026-02-0${i + 1}`, 'selftest');
    const got = await runStoreSelfTest(store, storeChecks.filter((c) => c.name === USAGE));
    expect(got[0]).toMatchObject({ name: USAGE, ok: false });
  });

  it('never tidies a SELFTEST epic that this run did not touch', async () => {
    const store = new FakeStore();
    await store.addQuestion({ epic: 'SELFTEST-42', issue: 'SELFTEST-43', test: 'uncertainty', text: 'Real?', status: 'answered', outcome: null, askedAt: '2026-01-01T00:00:00.000Z', askedOf: null, commentId: '1' });
    await store.markDirty('SELFTEST-42');
    await runStoreSelfTest(store);
    expect((await store.questions({ epic: 'SELFTEST-42' })).map((q) => q.status)).toEqual(['answered']);
    expect(await store.stalled(new Date().toISOString())).toContain('SELFTEST-42');
  });

  it('still fails the usage check when the first reservation was accepted and a later one was wrong', async () => {
    const store = new FakeStore();
    store.reserveUsage = async () => 'ok';
    const got = await runStoreSelfTest(store, storeChecks.filter((c) => c.name === USAGE));
    expect(got[0]).toMatchObject({ name: USAGE, ok: false });
    expect(got[0]?.error).toMatch(/selftest reservations on day 1/);
  });

  it('reports a failing check with its message instead of throwing', async () => {
    const broken: StoreCheck = { name: 'always_fails', async run() { throw new Error('boom'); } };
    expect(await runStoreSelfTest(new FakeStore(), [broken])).toEqual([{ name: 'always_fails', ok: false, error: 'boom' }]);
  });

  it('runs up to `concurrency` checks at once and keeps the order of the results', async () => {
    let running = 0;
    let most = 0;
    const checks: StoreCheck[] = Array.from({ length: 8 }, (_, i) => ({
      name: `c${i}`,
      async run() { running++; most = Math.max(most, running); await sleep(10 + (8 - i) * 3); running--; },
    }));
    const got = await runStoreSelfTest(new FakeStore(), checks, { concurrency: 3 });
    expect(most).toBe(3);
    expect(got.map((r) => r.name)).toEqual(checks.map((c) => c.name));
  });

  it('leaves no SELFTEST epic for the hourly sweep to pick up', async () => {
    const store = new FakeStore();
    await runStoreSelfTest(store);
    expect((await store.stalled(new Date().toISOString())).filter((e) => e.startsWith('SELFTEST-'))).toEqual([]);
  });

  it('tidies only SELFTEST epics, never one of the app', async () => {
    const store = new FakeStore();
    const touchesReal: StoreCheck = { name: 'touches_real', async run(s) { await s.markDirty('PW-1'); await s.markDirty('SELFTEST-7'); } };
    await runStoreSelfTest(store, [touchesReal]);
    expect(await store.stalled(new Date().toISOString())).toEqual(['PW-1']);
  });

  describe('deadline (fake clock)', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    /** Runs the self-test and reports whether it has returned, without waiting for it */
    function start(store: FakeStore, checks: StoreCheck[], deadlineMs: number) {
      const t0 = Date.now();
      const state: { done: boolean; at: number; got: Awaited<ReturnType<typeof runStoreSelfTest>> | null } = { done: false, at: -1, got: null };
      void runStoreSelfTest(store, checks, { concurrency: 1, deadlineMs }).then((got) => { state.done = true; state.at = Date.now() - t0; state.got = got; });
      return state;
    }

    it('returns by the deadline even if a started check never finishes, and says it did not finish', async () => {
      const hangs: StoreCheck = { name: 'hangs', async run() { await new Promise(() => {}); } };
      const r = start(new FakeStore(), [hangs], 20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(r.done).toBe(true);
      expect(r.at).toBeLessThanOrEqual(20_000);
      expect(r.got).toEqual([{ name: 'hangs', ok: false, error: NOT_FINISHED }]);
    });

    it('does not start a check once the time for checks is over', async () => {
      const slow: StoreCheck = { name: 'slow', async run() { await sleep(30_000); } };
      const late: StoreCheck = { name: 'late', async run() { /* nunca corre */ } };
      const r = start(new FakeStore(), [slow, late], 20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(r.done).toBe(true);
      expect(r.got).toEqual([{ name: 'slow', ok: false, error: NOT_FINISHED }, { name: 'late', ok: false, error: NOT_RUN }]);
    });

    it('a check cut off by the deadline cannot write anything afterwards', async () => {
      const store = new FakeStore();
      const keepsGoing: StoreCheck = { name: 'keeps_going', async run(s) { await s.markDirty('SELFTEST-cut1'); await sleep(60_000); await s.markDirty('PW-9'); } };
      const r = start(store, [keepsGoing], 20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(r.done).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await store.stalled(new Date().toISOString())).not.toContain('PW-9');
    });

    it('returns by the deadline when the cleanup is slow, and the next run finishes that cleanup', async () => {
      const store = new FakeStore();
      const dirties: StoreCheck = { name: 'dirties', async run(s) { await s.markDirty('SELFTEST-left1'); } };
      const realStalled = store.stalled.bind(store);
      store.stalled = async (now) => { await sleep(60_000); return realStalled(now); };
      const r = start(store, [dirties], 20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(r.done).toBe(true);
      expect(r.got).toEqual([{ name: 'dirties', ok: true }]);
      expect(await realStalled(new Date().toISOString())).toContain('SELFTEST-left1');
      store.stalled = realStalled;
      const next = start(store, [], 20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(next.done).toBe(true);
      expect(await store.stalled(new Date().toISOString())).not.toContain('SELFTEST-left1');
    });
  });
});
