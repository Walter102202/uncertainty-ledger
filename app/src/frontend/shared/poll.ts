// UI polling: the block while it evaluates, the sample data load and the hours re-read before freezing.
// A failed call does not stop the polling: it is retried on the next round until the window ends.
// Closing the screen stops it before the next call.
import type { Job } from '../../core/types';
import { errorText } from './errors';
import { JOB_POLL_FOR_MS, JOB_POLL_MS, seedStatus } from './jobs';

export type PollOutcome<T> =
  | { kind: 'done'; value: T }
  | { kind: 'timed_out'; last: T | null; error: string | null }
  | { kind: 'stopped' };

export interface Clock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  stopped: () => boolean;
}

export interface PollOptions<T> extends Clock {
  everyMs: number; forMs: number; firstDelayMs?: number;
  onValue?: (v: T) => void;
  /** The error of the last call, or null once a call works again. */
  onError?: (error: string | null) => void;
}

/** Asks every `everyMs` while `keepGoing` says yes, up to `forMs`. */
export async function pollWhile<T>(fetch: () => Promise<T>, keepGoing: (v: T) => boolean, o: PollOptions<T>): Promise<PollOutcome<T>> {
  const start = o.now();
  let last: T | null = null;
  let error: string | null = null;
  let delay = o.firstDelayMs ?? o.everyMs;
  for (;;) {
    await o.sleep(delay);
    if (o.stopped()) return { kind: 'stopped' };
    if (o.now() - start >= o.forMs) return { kind: 'timed_out', last, error };
    try {
      const v = await fetch();
      if (o.stopped()) return { kind: 'stopped' };
      last = v;
      if (error !== null) { error = null; o.onError?.(null); }
      o.onValue?.(v);
      if (!keepGoing(v)) return { kind: 'done', value: v };
    } catch (e) {
      if (o.stopped()) return { kind: 'stopped' };
      error = errorText(e);
      o.onError?.(error);
    }
    delay = o.everyMs;
  }
}

/** Real clock that can be stopped: stop() wakes the current wait and leaves no timers. */
export function stopper(): Clock & { stop: () => void } {
  let halted = false;
  let pending: { timer: ReturnType<typeof setTimeout>; wake: () => void } | null = null;
  return {
    now: () => Date.now(),
    stopped: () => halted,
    sleep: (ms) => new Promise<void>((resolve) => {
      if (halted) { resolve(); return; }
      const wake = () => { pending = null; resolve(); };
      pending = { timer: setTimeout(wake, ms), wake };
    }),
    stop: () => {
      halted = true;
      if (pending) { clearTimeout(pending.timer); pending.wake(); }
    },
  };
}

/** What the block says when the 5 minutes have passed and the evaluation is still running. */
export function stillWorkingNotice(error: string | null): { appearance: 'error' | 'information'; text: string } {
  return error
    ? { appearance: 'error', text: error }
    : { appearance: 'information', text: 'Still evaluating. Check back in a minute.' };
}

export type SeedStatus = ReturnType<typeof seedStatus>;

/** How the sample data button ends up when the polling ends. If the job did not finish, the button is active again. */
export function seedAfterPoll(out: PollOutcome<Job>): SeedStatus | null {
  if (out.kind === 'stopped') return null;
  if (out.kind === 'done') return seedStatus(out.value);
  if (out.error) return { text: out.error, busy: false, done: false, retry: true };
  const progress = out.last ? seedStatus(out.last).text.replace(/[.…]+$/, '') : 'Loading';
  return { text: `${progress}. This is taking longer than usual.`, busy: false, done: false, retry: true };
}

export type FreezeRefresh = { kind: 'ok' } | { kind: 'blocked'; why: string } | { kind: 'stopped' };

const REFRESH_FAILED = 'The hours could not be read again, so the table may be out of date. Try again before freezing.';
const REFRESH_SLOW = 'Reading the hours did not finish in 2 minutes. Try again before freezing.';
const REFRESH_UNCHECKED = 'Could not check that the hours were read again. Try again before freezing.';

/** Re-reads the hours before freezing. Only 'ok' allows freezing: if it failed or did not finish, it says why. */
export async function refreshHoursForFreeze(d: Clock & {
  refresh: () => Promise<{ jobId: number }>;
  getJob: (jobId: number) => Promise<Job>;
  onProgress?: (text: string) => void;
}): Promise<FreezeRefresh> {
  let jobId: number;
  try {
    ({ jobId } = await d.refresh());
  } catch (e) {
    return d.stopped() ? { kind: 'stopped' } : { kind: 'blocked', why: errorText(e) };
  }
  if (d.stopped()) return { kind: 'stopped' };
  const out = await pollWhile(() => d.getJob(jobId), (j) => j.status === 'queued' || j.status === 'running', {
    everyMs: JOB_POLL_MS, forMs: JOB_POLL_FOR_MS, now: d.now, sleep: d.sleep, stopped: d.stopped,
    onValue: (j) => { if (j.progress && j.status !== 'done') d.onProgress?.(j.progress); },
  });
  if (out.kind === 'stopped') return out;
  if (out.kind === 'done') return out.value.status === 'done' ? { kind: 'ok' } : { kind: 'blocked', why: REFRESH_FAILED };
  return { kind: 'blocked', why: out.error ? REFRESH_UNCHECKED : REFRESH_SLOW };
}
