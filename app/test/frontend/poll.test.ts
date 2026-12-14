// Polling that keeps going when a call fails, ends on time and can be stopped.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../src/core/types';
import { SEED_JOBS } from '../../src/frontend/fixtures/views';
import { pollWhile, refreshHoursForFreeze, seedAfterPoll, stillWorkingNotice, stopper } from '../../src/frontend/shared/poll';

/** Fake clock: sleep advances time; stop() makes stopped() true. */
function clock() {
  let t = 0;
  let halted = false;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => { sleeps.push(ms); t += ms; },
    stopped: () => halted,
    stop: () => { halted = true; },
    sleeps,
  };
}

const failing = (msg: string) => async () => { throw new Error(msg); };
function sequence<T>(...steps: (T | Error)[]) {
  let i = 0;
  const calls = { n: 0 };
  const fetch = async () => {
    calls.n += 1;
    const s = steps[Math.min(i++, steps.length - 1)]!;
    if (s instanceof Error) throw s;
    return s;
  };
  return { fetch, calls };
}

describe('pollWhile', () => {
  it('keeps asking every 3 s after a failed call, until the result arrives', async () => {
    const c = clock();
    const { fetch, calls } = sequence<string>('queued', new Error('network'), 'ready');
    const seen: string[] = [];
    const out = await pollWhile(fetch, (v) => v !== 'ready', { everyMs: 3000, forMs: 300_000, ...c, onValue: (v) => seen.push(v) });
    expect(out).toEqual({ kind: 'done', value: 'ready' });
    expect(calls.n).toBe(3);
    expect(seen).toEqual(['queued', 'ready']);
    expect(c.sleeps).toEqual([3000, 3000, 3000]);
  });

  it('gives up at the end of the window and returns the last error to show', async () => {
    const c = clock();
    const out = await pollWhile(failing('network'), () => true, { everyMs: 3000, forMs: 9000, ...c });
    expect(out).toEqual({ kind: 'timed_out', last: null, error: 'Something went wrong. Try again.' });
  });

  it('can ask the first time right away', async () => {
    const c = clock();
    await pollWhile(async () => 'done', () => false, { everyMs: 2000, forMs: 120_000, firstDelayMs: 0, ...c });
    expect(c.sleeps).toEqual([0]);
  });

  it('makes no further call once it is stopped', async () => {
    const c = clock();
    let calls = 0;
    const fetch = async () => { calls += 1; if (calls === 2) c.stop(); return 'running'; };
    const out = await pollWhile(fetch, () => true, { everyMs: 2000, forMs: 120_000, ...c });
    expect(out).toEqual({ kind: 'stopped' });
    expect(calls).toBe(2);
  });

  it('says right away that a call failed, while it keeps trying', async () => {
    const c = clock();
    const errors: (string | null)[] = [];
    const { fetch } = sequence<string>(new Error('network'), 'ready');
    await pollWhile(fetch, (v) => v !== 'ready', { everyMs: 2000, forMs: 120_000, ...c, onError: (e) => errors.push(e) });
    expect(errors).toEqual(['Something went wrong. Try again.', null]);
  });

  it('does not report a value that arrived after it was stopped', async () => {
    const c = clock();
    const seen: string[] = [];
    const fetch = async () => { c.stop(); return 'late'; };
    expect(await pollWhile(fetch, () => true, { everyMs: 10, forMs: 100, ...c, onValue: (v) => seen.push(v) })).toEqual({ kind: 'stopped' });
    expect(seen).toEqual([]);
  });
});

describe('stopper', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('wakes a pending wait at once and leaves no timer behind', async () => {
    vi.useFakeTimers();
    const s = stopper();
    let woke = false;
    const waiting = s.sleep(2000).then(() => { woke = true; });
    expect(vi.getTimerCount()).toBe(1);
    s.stop();
    await waiting;
    expect(woke).toBe(true);
    expect(s.stopped()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not wait at all once stopped', async () => {
    vi.useFakeTimers();
    const s = stopper();
    s.stop();
    await s.sleep(2000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits the time it was asked when nobody stops it', async () => {
    vi.useFakeTimers();
    const s = stopper();
    let woke = false;
    void s.sleep(2000).then(() => { woke = true; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(woke).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(woke).toBe(true);
  });
});

describe('stillWorkingNotice', () => {
  it('shows the last error when the 5 minutes end after failed calls', () => {
    expect(stillWorkingNotice('Something went wrong. Try again.')).toEqual({ appearance: 'error', text: 'Something went wrong. Try again.' });
  });

  it('says it is still evaluating when nothing failed', () => {
    expect(stillWorkingNotice(null)).toEqual({ appearance: 'information', text: 'Still evaluating. Check back in a minute.' });
  });
});

describe('seedAfterPoll', () => {
  const running = SEED_JOBS[1]!;

  it('re-enables the button and shows the error when getJob kept failing', () => {
    expect(seedAfterPoll({ kind: 'timed_out', last: running, error: 'Something went wrong. Try again.' }))
      .toEqual({ text: 'Something went wrong. Try again.', busy: false, done: false, retry: true });
  });

  it('re-enables the button when the load takes too long', () => {
    expect(seedAfterPoll({ kind: 'timed_out', last: running, error: null }))
      .toEqual({ text: 'Creating tickets (7 of 19). This is taking longer than usual.', busy: false, done: false, retry: true });
  });

  it('follows the job when it ends', () => {
    expect(seedAfterPoll({ kind: 'done', value: SEED_JOBS[3]! })).toMatchObject({ done: true });
    expect(seedAfterPoll({ kind: 'done', value: SEED_JOBS[4]! })).toMatchObject({ retry: true, busy: false });
  });
});

describe('refreshHoursForFreeze', () => {
  const job = (status: Job['status'], progress = ''): Job => ({ id: 3, kind: 'hours', key: 'sample:2026', status, data: null, progress, error: null });

  it('lets the freeze go ahead only when the hours were read again', async () => {
    const c = clock();
    const { fetch } = sequence<Job>(job('running', 'Reading hours (1 of 3)'), job('done'));
    const progress: string[] = [];
    const out = await refreshHoursForFreeze({ refresh: async () => ({ jobId: 3 }), getJob: fetch, onProgress: (p) => progress.push(p), ...c });
    expect(out).toEqual({ kind: 'ok' });
    expect(progress).toEqual(['Reading hours (1 of 3)']);
  });

  it('blocks the freeze when reading the hours failed', async () => {
    const c = clock();
    const out = await refreshHoursForFreeze({ refresh: async () => ({ jobId: 3 }), getJob: async () => job('failed'), ...c });
    expect(out).toEqual({ kind: 'blocked', why: 'The hours could not be read again, so the table may be out of date. Try again before freezing.' });
  });

  it('blocks the freeze when reading the hours did not finish in 2 minutes', async () => {
    const c = clock();
    const out = await refreshHoursForFreeze({ refresh: async () => ({ jobId: 3 }), getJob: async () => job('running'), ...c });
    expect(out).toEqual({ kind: 'blocked', why: 'Reading the hours did not finish in 2 minutes. Try again before freezing.' });
  });

  it('blocks the freeze when its progress could not be checked', async () => {
    const c = clock();
    const out = await refreshHoursForFreeze({ refresh: async () => ({ jobId: 3 }), getJob: failing('network'), ...c });
    expect(out).toEqual({ kind: 'blocked', why: 'Could not check that the hours were read again. Try again before freezing.' });
  });

  it('blocks the freeze when the refresh cannot start', async () => {
    const c = clock();
    const out = await refreshHoursForFreeze({ refresh: failing('FORBIDDEN'), getJob: async () => job('done'), ...c });
    expect(out).toEqual({ kind: 'blocked', why: 'You don\'t have permission to do this.' });
  });

  it('makes no getJob call after the modal is closed', async () => {
    const c = clock();
    let calls = 0;
    const getJob = async () => { calls += 1; if (calls === 1) c.stop(); return job('running'); };
    const out = await refreshHoursForFreeze({ refresh: async () => ({ jobId: 3 }), getJob, ...c });
    expect(out).toEqual({ kind: 'stopped' });
    expect(calls).toBe(1);
  });

  it('makes no getJob call at all when the modal closes while the refresh starts', async () => {
    const c = clock();
    let calls = 0;
    const out = await refreshHoursForFreeze({ refresh: async () => { c.stop(); return { jobId: 3 }; }, getJob: async () => { calls += 1; return job('done'); }, ...c });
    expect(out).toEqual({ kind: 'stopped' });
    expect(calls).toBe(0);
  });
});
