// Runs the StorePort checks against the real database. Called by the storeSelfTest resolver.
// Never throws: each check gives { name, ok, error? }.
//
// The usage-limit check spends the 'selftest' group (total limit of 5, never resets): it counts once per
// installation. When it passes, it is recorded in the store (the USAGE_PASSED_OP operation, with finishOp). In a
// later run, if the first reservation of that group is rejected and that record exists, it is reported as already
// checked, with ok and a note. Without the record, a rejection is a failure: nobody tested the limit on this installation.
import type { StorePort } from '../../ports';
import { storeChecks, type StoreCheck } from '../../selftest/storeChecks';

export interface SelfTestResult { name: string; ok: boolean; error?: string; note?: string }

export const ALREADY_CHECKED = 'Already checked on this install: an earlier run passed it and spent the selftest usage group';
export const NOT_FINISHED = 'Not finished in time';
export const NOT_RUN = 'Not run: out of time';
/** opId that records that the usage-limit check passed on this installation */
export const USAGE_PASSED_OP = 'selftest:usage-caps-passed';
/** opId with the SELFTEST-* epics a run touched and has not closed yet (if it ran out of time, the next run closes them) */
export const TIDY_PENDING_OP = 'selftest:tidy-pending';
/** Share of the deadline kept to record and close the epics: a quarter, up to 5 s */
const TIDY_SHARE = (deadlineMs: number): number => Math.min(5_000, Math.floor(deadlineMs / 4));
const LATE = Symbol('late');

/** Methods that leave an epic with something pending for the sweep, and how to get the epic from their arguments */
const TOUCHES_EPIC: Record<string, (args: unknown[]) => unknown> = {
  markQueued: (a) => a[0], clearQueued: (a) => a[0], tryLockEpic: (a) => a[0], markDirty: (a) => a[0],
  upsertComponent: (a) => (a[0] as { epic?: unknown } | undefined)?.epic,
  addQuestion: (a) => (a[0] as { epic?: unknown } | undefined)?.epic,
};

/**
 * concurrency: checks at once (4 by default). A run is about 400 statements (300 from the checks
 * and 100 from closing their epics), each a round trip to the Forge SQL service: in series it can get close to a
 * resolver's 25 s. The checks use their own epics and keys, so they can run together.
 * deadlineMs: hard deadline; it returns before it is reached, no matter what. The checks have until the deadline
 *   minus a quarter (5 s at most); the rest is for recording and closing the epics. A check that did not finish comes out
 *   with NOT_FINISHED and is not awaited: from then on its store rejects every call, so it writes nothing more. One
 *   that did not get to start comes out with NOT_RUN. Whatever cannot be closed in time is recorded and the next run closes it.
 * now: the time used to close the epics and record the usage-limit check (by default, the current time).
 * Results come out in the order of `checks`.
 */
export async function runStoreSelfTest(
  store: StorePort, checks: StoreCheck[] = storeChecks, o: { concurrency?: number; deadlineMs?: number; now?: string } = {},
): Promise<SelfTestResult[]> {
  const t0 = Date.now();
  const hardAt = o.deadlineMs === undefined ? Infinity : t0 + o.deadlineMs;
  const checksAt = o.deadlineMs === undefined ? Infinity : hardAt - TIDY_SHARE(o.deadlineMs);
  const concurrency = o.concurrency ?? 4;
  const now = o.now ?? new Date(t0).toISOString();
  const gate = { closed: false };
  const touched = new Set<string>();

  const out = await inPool<StoreCheck, SelfTestResult>(checks, concurrency, async (c) => {
    if (Date.now() >= checksAt) return { name: c.name, ok: false, error: NOT_RUN };
    const r = await before(checksAt, runOne(store, c, touched, now, gate));
    return r === LATE ? { name: c.name, ok: false, error: NOT_FINISHED } : r;
  });
  gate.closed = true;

  try {
    await before(hardAt, tidy(store, touched, now, concurrency));
  } catch (e) {
    out.push({ name: 'tidy_selftest_epics', ok: false, error: e instanceof Error ? e.message : String(e) });
  }
  return out;
}

/** The value of `p`, or LATE if it has not arrived by time `at`. `p` keeps running on its own and its error, if late, is not left unhandled */
function before<T>(at: number, p: Promise<T>): Promise<T | typeof LATE> {
  if (at === Infinity) return p;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(LATE), Math.max(0, at - Date.now()));
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e: unknown) => { clearTimeout(timer); reject(e); });
  });
}

/**
 * The checks leave their epics with "pending" work (dirty, an answered question, an old request). They belong to
 * no active project, so evaluateEpic skips them as out_of_scope without clearing those marks, and the hourly
 * sweep would queue them again forever. They are closed through the same port, without deleting anything, and only those this
 * run touched (or an earlier one that ran out of time) and that start with SELFTEST- (both conditions: never an epic of
 * the app, even if it has that name). First they are recorded in TIDY_PENDING_OP; when done, the record is left empty.
 */
async function tidy(store: StorePort, touched: Set<string>, now: string, concurrency: number): Promise<void> {
  const earlier = await store.reserveOp(TIDY_PENDING_OP);
  const left = !earlier.fresh && Array.isArray(earlier.result) ? earlier.result.filter((e): e is string => typeof e === 'string') : [];
  const pending = new Set([...left, ...touched].filter((e) => e.startsWith('SELFTEST-')));
  if (pending.size === 0) return;
  await store.finishOp(TIDY_PENDING_OP, [...pending]);
  const mine = (await store.stalled(now)).filter((e) => pending.has(e));
  await inPool(mine, concurrency, async (epic) => {
    await store.clearQueued(epic);
    const c = await store.getComponent(epic);
    if (c !== null && (c.state === 'queued' || c.state === 'evaluating')) await store.upsertComponent({ ...c, state: 'idle' });
    const token = `selftest-tidy-${Math.random().toString(36).slice(2)}`;
    if (await store.tryLockEpic(epic, token, now)) await store.unlockEpic(epic, token);
    for (const q of await store.questions({ epic, status: 'answered' })) await store.updateQuestion(q.id, { status: 'closed', outcome: 'dropped' });
  });
  await store.finishOp(TIDY_PENDING_OP, []);
}

/** fn over each item, up to `n` at once; results in the order of `items` */
async function inPool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  return out;
}

async function runOne(store: StorePort, c: StoreCheck, touched: Set<string>, now: string, gate: { closed: boolean }): Promise<SelfTestResult> {
  const selftest: string[] = [];
  try {
    await c.run(watch(store, selftest, touched, gate));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (gate.closed) return { name: c.name, ok: false, error: NOT_FINISHED };
    if (selftest.length > 0 && selftest[0] !== 'ok' && await usagePassedBefore(store)) return { name: c.name, ok: true, note: ALREADY_CHECKED };
    return { name: c.name, ok: false, error };
  }
  // It passed with its first group reservation accepted: this is the run that tested the limits; it is recorded for later runs
  if (selftest[0] === 'ok' && !gate.closed) {
    try { await store.finishOp(USAGE_PASSED_OP, { at: now }); } catch { /* without the record, the next run will report it as a failure */ }
  }
  return { name: c.name, ok: true };
}

/** Reads the record with reserveOp: if it did not exist, it is created with no result, which reads the same as "did not pass" */
async function usagePassedBefore(store: StorePort): Promise<boolean> {
  try {
    const r = await store.reserveOp(USAGE_PASSED_OP);
    return !r.fresh && r.result !== null && r.result !== undefined;
  } catch {
    return false;
  }
}

/**
 * The same store, recording what each reserveUsage of the 'selftest' group returns and each epic touched. When
 * `gate` closes (the checks ran out of time), every call is rejected: a check that kept
 * running writes nothing more
 */
function watch(store: StorePort, selftest: string[], touched: Set<string>, gate: { closed: boolean }): StorePort {
  return new Proxy(store, {
    get(target, prop, receiver) {
      const v0: unknown = Reflect.get(target, prop, receiver);
      if (prop === 'reserveUsage') {
        return async (day: string, bucket: 'eval' | 'diag' | 'selftest') => {
          if (gate.closed) throw new Error(NOT_FINISHED);
          const r = await target.reserveUsage(day, bucket);
          if (bucket === 'selftest') selftest.push(r);
          return r;
        };
      }
      if (typeof v0 !== 'function') return v0;
      const fn = (v0 as (...a: unknown[]) => unknown).bind(target);
      const epicOf = typeof prop === 'string' ? TOUCHES_EPIC[prop] : undefined;
      return (...args: unknown[]) => {
        if (gate.closed) return Promise.reject(new Error(NOT_FINISHED));
        const epic = epicOf?.(args);
        if (typeof epic === 'string') touched.add(epic);
        return fn(...args);
      };
    },
  });
}
