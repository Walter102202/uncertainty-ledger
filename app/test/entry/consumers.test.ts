import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORK, consume, parseQueueMsg, type Work } from '../../src/entry/consumers';
import { world } from '../app/world';

afterEach(() => { vi.restoreAllMocks(); });

function spies(): Work & { [K in keyof Work]: ReturnType<typeof vi.fn> } {
  return {
    evaluateEpic: vi.fn(async () => ({ done: 'proof_on_file' as const })),
    sweep: vi.fn(async () => 0),
    runSeedJob: vi.fn(async () => undefined),
    runHoursJob: vi.fn(async () => undefined),
    runRegressionItem: vi.fn(async () => undefined),
    runMigrations: vi.fn(async () => undefined),
  };
}

describe('parseQueueMsg: only the four QueueMsg shapes get through', () => {
  it('accepts the shapes of types.ts', () => {
    expect(parseQueueMsg({ t: 'evaluate', epic: 'PW-1500', reason: 'answer' })).toEqual({ t: 'evaluate', epic: 'PW-1500', reason: 'answer' });
    expect(parseQueueMsg({ t: 'evaluate', epic: 'PW-1500', reason: 'manual', requestId: 'r-1' })).toEqual({ t: 'evaluate', epic: 'PW-1500', reason: 'manual', requestId: 'r-1' });
    expect(parseQueueMsg({ t: 'evaluate', epic: 'PW-1500', reason: 'manual', requestId: 'x'.repeat(65) })).toEqual({ t: 'evaluate', epic: 'PW-1500', reason: 'manual' });
    expect(parseQueueMsg({ t: 'job', jobId: 3, item: 20001 })).toEqual({ t: 'job', jobId: 3, item: 20001 });
    expect(parseQueueMsg({ t: 'migrate' })).toEqual({ t: 'migrate' });
    expect(parseQueueMsg({ t: 'sweep', extra: 1 })).toEqual({ t: 'sweep' });
  });

  it('rejects anything else', () => {
    for (const bad of [null, undefined, 'evaluate', {}, { t: 'evaluate', epic: '', reason: 'event' }, { t: 'evaluate', epic: 'PW-1', reason: 'whim' },
      { t: 'job', jobId: '3', item: 0 }, { t: 'job', jobId: 3, item: -1 }, { t: 'job', jobId: 1.5, item: 0 }, { t: 'drop-tables' }]) {
      expect(parseQueueMsg(bad)).toBeNull();
    }
  });
});

describe('consume: the queue consumer never throws, so Forge never retries a paid call', () => {
  it('evaluate → evaluateEpic(d, epic, reason)', async () => {
    const w = world();
    const s = spies();
    await consume(() => w.d, { t: 'evaluate', epic: 'PW-1500', reason: 'event' }, s);
    expect(s.evaluateEpic).toHaveBeenCalledWith(w.d, 'PW-1500', 'event');
  });

  it('evaluate with the requestId of an Evaluate now click → evaluateEpic(d, epic, reason, requestId)', async () => {
    const w = world();
    const s = spies();
    await consume(() => w.d, { t: 'evaluate', epic: 'PW-1500', reason: 'manual', requestId: 'r-1' }, s);
    expect(s.evaluateEpic).toHaveBeenCalledWith(w.d, 'PW-1500', 'manual', 'r-1');
  });

  it('job → by Job.kind: seed → runSeedJob, hours → runHoursJob, regression → runRegressionItem', async () => {
    const w = world();
    const s = spies();
    const seed = (await w.f.store.createJobOnce('seed', 'SBX', {})).id;
    const hours = (await w.f.store.createJobOnce('hours', 'real:2026', {})).id;
    const regression = (await w.f.store.createJobOnce('regression', 'r1', {})).id;
    await consume(() => w.d, { t: 'job', jobId: seed, item: 0 }, s);
    await consume(() => w.d, { t: 'job', jobId: hours, item: 10002 }, s);
    await consume(() => w.d, { t: 'job', jobId: regression, item: 4 }, s);
    expect(s.runSeedJob).toHaveBeenCalledWith(w.d, seed);
    expect(s.runHoursJob).toHaveBeenCalledWith(w.d, hours, 10002);
    expect(s.runRegressionItem).toHaveBeenCalledWith(w.d, regression, 4);
  });

  it('a job that does not exist is dropped, and the log names it with its item', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    const s = spies();
    await consume(() => w.d, { t: 'job', jobId: 99, item: 4 }, s);
    expect([s.runSeedJob, s.runHoursJob, s.runRegressionItem].every((f) => f.mock.calls.length === 0)).toBe(true);
    expect(String(log.mock.calls[0]?.[0])).toMatch(/job 99 item 4 .*not found/);
  });

  it('a job that cannot be read before dispatch is logged with id and item and marked failed, so it does not stay queued', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    const s = spies();
    const job = (await w.f.store.createJobOnce('hours', 'real:2026', {})).id;
    w.f.store.faults.fail('getJob', { error: new Error('sql down') });
    await expect(consume(() => w.d, { t: 'job', jobId: job, item: 3 }, s)).resolves.toBeUndefined();
    expect(s.runHoursJob).not.toHaveBeenCalled();
    const failed = await w.f.store.getJob(job);
    expect(failed?.status).toBe('failed');
    expect(failed?.error).toMatch(/Try again\.$/);
    expect(failed?.error).not.toContain('sql down');
    expect(String(log.mock.calls[0]?.[0])).toMatch(new RegExp(`job ${job} item 3 .*sql down`));
  });

  it('marking the job failed is best effort: if that also fails, it still resolves and logs both', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    const job = (await w.f.store.createJobOnce('seed', 'SBX', {})).id;
    w.f.store.faults.fail('getJob', { error: new Error('sql down') }).fail('updateJob', { error: new Error('still down') });
    await expect(consume(() => w.d, { t: 'job', jobId: job, item: 0 }, spies())).resolves.toBeUndefined();
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes(`job ${job} item 0`) && l.includes('sql down'))).toBe(true);
    expect(lines.some((l) => l.includes(`job ${job} item 0`) && l.includes('still down'))).toBe(true);
  });

  it('a job of an unknown kind is dropped, logged and marked failed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    const s = spies();
    const job = (await w.f.store.createJobOnce('mystery' as never, 'x', {})).id;
    await consume(() => w.d, { t: 'job', jobId: job, item: 0 }, s);
    expect([s.runSeedJob, s.runHoursJob, s.runRegressionItem].every((f) => f.mock.calls.length === 0)).toBe(true);
    expect((await w.f.store.getJob(job))?.status).toBe('failed');
    expect(String(log.mock.calls[0]?.[0])).toMatch(new RegExp(`job ${job} item 0 .*mystery`));
  });

  it('a job whose run throws is logged with its kind, id and item; an evaluation with its epic and reason', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    const s = spies();
    s.runHoursJob.mockRejectedValue(new Error('jira 500'));
    s.evaluateEpic.mockRejectedValue(new Error('model down'));
    const job = (await w.f.store.createJobOnce('hours', 'real:2026', {})).id;
    await consume(() => w.d, { t: 'job', jobId: job, item: 10002 }, s);
    await consume(() => w.d, { t: 'evaluate', epic: 'PW-1500', reason: 'answer' }, s);
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines[0]).toMatch(new RegExp(`hours job ${job} item 10002 .*jira 500`));
    expect(lines[1]).toMatch(/evaluate PW-1500 \(answer\).*model down/);
    expect(lines.every((l) => !/\bjob failed\b/.test(l))).toBe(true);
  });

  it('migrate → runMigrations, without building the other adapters', async () => {
    const s = spies();
    const deps = vi.fn(() => { throw new Error('not needed'); });
    await consume(deps, { t: 'migrate' }, s);
    expect(s.runMigrations).toHaveBeenCalledTimes(1);
    expect(deps).not.toHaveBeenCalled();
  });

  it('sweep → sweep(d)', async () => {
    const w = world();
    const s = spies();
    await consume(() => w.d, { t: 'sweep' }, s);
    expect(s.sweep).toHaveBeenCalledWith(w.d);
  });

  it('resolves even when the work, the store or the adapters throw, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    const s = spies();
    for (const k of Object.keys(s) as (keyof Work)[]) s[k].mockRejectedValue(new Error(`${k} broke`));
    const job = (await w.f.store.createJobOnce('seed', 'SBX', {})).id;
    await expect(consume(() => w.d, { t: 'evaluate', epic: 'PW-1500', reason: 'event' }, s)).resolves.toBeUndefined();
    await expect(consume(() => w.d, { t: 'job', jobId: job, item: 0 }, s)).resolves.toBeUndefined();
    await expect(consume(() => w.d, { t: 'migrate' }, s)).resolves.toBeUndefined();
    await expect(consume(() => w.d, { t: 'sweep' }, s)).resolves.toBeUndefined();
    await expect(consume(() => { throw new Error('adapter'); }, { t: 'sweep' }, s)).resolves.toBeUndefined();
    w.f.store.getJob = async () => { throw new Error('sql down'); };
    await expect(consume(() => w.d, { t: 'job', jobId: job, item: 0 }, s)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
  });

  it('ignores a body that is not a QueueMsg', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = spies();
    await expect(consume(() => world().d, { t: 'evaluate' }, s)).resolves.toBeUndefined();
    expect(s.evaluateEpic).not.toHaveBeenCalled();
  });

  it('by default runs the real use cases: sweep with nothing stalled requests nothing', async () => {
    const w = world();
    await consume(() => w.d, { t: 'sweep' }, WORK);
    expect(w.f.queue.messages).toHaveLength(0);
  });
});
