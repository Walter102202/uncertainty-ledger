// The regression inside Forge, against the doubles. The fake model answers according to the
// case it receives; the prompt and the verifier are the real ones.
import { describe, expect, it } from 'vitest';
import { LlmError } from '../../src/ports';
import type { EpicSnapshot, Verdict } from '../../src/core/types';
import { buildPrompt } from '../../src/core/ai/prompt';
import { EVALUATION_PAUSED, MODELS } from '../../src/core/ai/models';
import { LIMITS } from '../../src/app/evaluateEpic';
import { AppError } from '../../src/app/access';
import { originalPrompt, suiteCases, type RegressionCase } from '../../src/regression/material';
import {
  diagnosticsOn, getDiagnostics, getRegression, runRegressionItem, startRegression, REGRESSION_LIMITS, type DiagDeps,
} from '../../src/app/regression';
import { makeFakes, makeViewer, newComponent, type Fakes, type RunRequest } from '../fakes';

const DAY = '2026-12-08';
const MODEL = 'claude-sonnet-5-5';
const admin = makeViewer({ isAdmin: true, projects: ['PW', 'CF'] });

function world(o: { enabled?: boolean } = {}): { f: Fakes; d: DiagDeps } {
  const f = makeFakes();
  return { f, d: Object.assign(f, { diagnosticsEnabled: o.enabled ?? true }) };
}

/** Each case, keyed by the exact message the model receives */
const BY_USER = new Map(suiteCases('all').map((c) => [buildPrompt(c.snapshot(), c.links(), LIMITS.maxInputChars).user, c]));
function caseOf(req: RunRequest): RegressionCase {
  const c = BY_USER.get(req.user);
  if (!c) throw new Error('unknown case');
  return c;
}
const FROZEN_BY_PROMPT = new Map(suiteCases('frozen').map((c) => [originalPrompt(c.frozen!), c]));

/** record_evaluation arguments the real verifier accepts, with quotes that really are in the ticket */
function argsFor(verdict: Verdict, s: EpicSnapshot, o: { invented?: boolean } = {}): Record<string, unknown> {
  const child = s.issues[0]!;
  const text = o.invented ? 'we benchmarked four entirely made up designs' : child.description.split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  const q = { issue: child.key, text };
  const proof = verdict === 'proof_on_file';
  const status = proof ? 'shown' : verdict === 'routine' ? 'not_applicable' : 'missing';
  const quote = proof ? q : null;
  const role = verdict === 'routine' ? 'excluded' : 'research';
  return {
    verdict, reason: `Fake ${verdict}`,
    evidence: proof || o.invented ? [q] : [],
    tests: { permitted_purpose: { status, quote }, technological: { status, quote }, uncertainty: { status, quote }, experimentation: { status, quote } },
    issues: s.issues.map((i) => ({ key: i.key, role, exclusion_reason: role === 'excluded' ? 'Fake exclusion' : null })),
    questions: [], info_sought: [],
  };
}

/** The fake model: gets everything right except what override says (by case name) */
function fakeModel(f: Fakes, override: Record<string, (c: RegressionCase) => unknown> = {}): void {
  f.llm.answer((req) => {
    const c = caseOf(req);
    return override[c.name]?.(c) ?? argsFor(c.expected[0]!, c.snapshot());
  });
}

/** Runs the queued messages, like the consumer */
async function drain(f: Fakes): Promise<number> {
  const msgs = f.queue.take();
  for (const m of msgs) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
  return msgs.length;
}

async function code(p: Promise<unknown>): Promise<string> {
  try { await p; } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    return (e as AppError).code;
  }
  throw new Error('expected AppError');
}

const START = { model: MODEL, runs: 1, prompt: 'v2' as const, suite: 'frozen' as const };

/** The regressions created (without the index) */
const regressions = (f: Fakes) => f.store.state.jobs.filter((j) => j.kind === 'regression' && j.key !== 'index');

/** The first n reads of the index wait until all n arrive: so all of them read it before any of them writes it */
function holdIndexReads(f: Fakes, n: number): void {
  let arrived = 0;
  let release!: () => void;
  const all = new Promise<void>((r) => { release = r; });
  const getJob = f.store.getJob.bind(f.store);
  f.store.getJob = async (id: number) => {
    const job = await getJob(id);
    if (job?.key === 'index' && arrived < n) {
      arrived += 1;
      if (arrived === n) release();
      await all;
    }
    return job;
  };
}

/** The queue fails on push number n (counting from 1); the others go through */
function failPushNumber(f: Fakes, n: number): void {
  let calls = 0;
  const push = f.queue.push.bind(f.queue);
  f.queue.push = (msg, o) => (++calls === n ? Promise.reject(new Error('queue down')) : push(msg, o));
}

describe('diagnosticsOn', () => {
  it('only with UL_DIAGNOSTICS equal to 1', () => {
    expect(diagnosticsOn({ UL_DIAGNOSTICS: '1' })).toBe(true);
    for (const v of [undefined, '0', 'true', ' 1', '']) expect(diagnosticsOn({ UL_DIAGNOSTICS: v })).toBe(false);
  });
});

describe('startRegression', () => {
  it('only an admin, and only with diagnostics on', async () => {
    const { f, d } = world();
    expect(await code(startRegression(d, makeViewer({ projects: ['PW'] }), START))).toBe('FORBIDDEN');
    const off = world({ enabled: false });
    expect(await code(startRegression(off.d, admin, START))).toBe('FORBIDDEN');
    expect(f.queue.messages).toHaveLength(0);
    expect(off.f.queue.messages).toHaveLength(0);
    expect(f.store.state.jobs.filter((j) => j.key !== 'index')).toHaveLength(0);
  });

  it('rejects malformed requests without creating anything', async () => {
    const { f, d } = world();
    const bad: unknown[] = [
      { ...START, runs: 0 }, { ...START, runs: 6 }, { ...START, runs: 1.5 }, { ...START, runs: '3' },
      { ...START, model: '' }, { ...START, model: 'claude sonnet' }, { ...START, model: 42 },
      { ...START, prompt: 'v3' }, { ...START, suite: 'everything' },
      { ...START, prompt: 'original', suite: 'adversarial' }, { ...START, prompt: 'original', suite: 'all' },
      null,
    ];
    for (const o of bad) expect(await code(startRegression(d, admin, o as never)), JSON.stringify(o)).toBe('BAD_INPUT');
    expect(f.queue.messages).toHaveLength(0);
  });

  it('queues one item per case and run, 6 per minute and with no serial key', async () => {
    const { f, d } = world();
    const { jobId } = await startRegression(d, admin, { ...START, suite: 'all', runs: 2 });
    const msgs = f.queue.take();
    expect(msgs).toHaveLength(38);
    expect(msgs.map((m) => m.msg)).toEqual(msgs.map((_, k) => ({ t: 'job', jobId, item: k })));
    expect(msgs.map((m) => m.delaySeconds)).toEqual(msgs.map((_, k) => Math.floor(k / 6) * 60));
    expect(msgs.every((m) => m.serialKey === null)).toBe(true);
    const job = f.store.state.jobs.find((j) => j.id === jobId)!;
    expect(job).toMatchObject({ kind: 'regression', status: 'running', progress: '0 of 38' });
  });

  it('with 5 runs of everything, no item goes past the 15-minute queue delay', async () => {
    const { f, d } = world();
    await startRegression(d, admin, { ...START, suite: 'all', runs: 5 });
    const delays = f.queue.take().map((m) => m.delaySeconds);
    expect(delays).toHaveLength(95);
    expect(Math.max(...delays)).toBeLessThanOrEqual(900);
  });

  it('the original prompt runs only the 10 frozen cases', async () => {
    const { f, d } = world();
    await startRegression(d, admin, { ...START, prompt: 'original', runs: 3 });
    expect(f.queue.take()).toHaveLength(30);
  });

  it('if the queue fails halfway, the regression ends failed, what was queued does not run and the immediate retry creates another', async () => {
    const { f, d } = world();
    fakeModel(f);
    failPushNumber(f, 7);
    await expect(startRegression(d, admin, START)).rejects.toThrow();
    const failed = regressions(f)[0]!;
    expect(failed).toMatchObject({ status: 'failed', error: 'Could not queue the regression. Try again.' });

    const r = await getRegression(d, admin, failed.id);
    expect(r.done).toBe(true);
    expect(r.error).toBe('Could not queue the regression. Try again.');
    expect(r.runs[0]!.failed).toHaveLength(10);

    expect(await drain(f)).toBeGreaterThan(0);
    expect(f.llm.calls).toHaveLength(0);

    const next = await startRegression(d, admin, START);   // same minute, same request
    expect(next.jobId).not.toBe(failed.id);
    expect(f.queue.messages).toHaveLength(10);
    expect((await getRegression(d, admin, next.jobId)).error).toBeNull();
  });

  it('if the index could not be written, the next one follows the chain and does not get stuck', async () => {
    const { f, d } = world();
    fakeModel(f);
    f.store.faults.fail('updateJob');
    await expect(startRegression(d, admin, START)).rejects.toThrow();
    const lost = regressions(f)[0]!;
    expect(lost.status).toBe('failed');
    const next = await startRegression(d, admin, START);
    expect(next.jobId).not.toBe(lost.id);
    expect(f.queue.messages).toHaveLength(10);
    expect(await startRegression(d, admin, { ...START, model: 'claude-haiku-5-5' })).toEqual(next);
  });

  it('does not run with Opus models: on Forge only Haiku or Sonnet (decision of 2026-12-09)', async () => {
    const { f, d } = world();
    await expect(startRegression(d, admin, { ...START, model: 'claude-opus-5-5' })).rejects.toThrow(/Opus/);
    expect(f.queue.messages).toHaveLength(0);
  });

  it('two requests at once create a single regression, even if both read the index before either writes it', async () => {
    const { f, d } = world();
    holdIndexReads(f, 2);
    const [a, b] = await Promise.all([
      startRegression(d, admin, START),
      startRegression(d, admin, { ...START, model: 'claude-haiku-5-5', suite: 'all' }),
    ]);
    expect(a).toEqual(b);
    expect(regressions(f)).toHaveLength(1);
    expect(f.queue.messages.length === 10 || f.queue.messages.length === 18).toBe(true);
    expect(new Set(f.queue.messages.map((m) => (m.msg.t === 'job' ? m.msg.jobId : 0)))).toEqual(new Set([a.jobId]));
  });

  it('queues in parallel batches of up to 10, in order', async () => {
    const { f, d } = world();
    let inFlight = 0;
    let most = 0;
    const push = f.queue.push.bind(f.queue);
    f.queue.push = async (msg, o) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      try { return await push(msg, o); } finally { inFlight -= 1; }
    };
    const { jobId } = await startRegression(d, admin, { ...START, suite: 'all', runs: 5 });
    expect(most).toBe(10);
    expect(f.queue.messages.map((m) => m.msg)).toEqual(Array.from({ length: 95 }, (_, k) => ({ t: 'job', jobId, item: k })));
  });

  it('one regression at a time: while it runs, another request returns the same one and queues nothing', async () => {
    const { f, d } = world();
    fakeModel(f);
    const first = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    expect(await startRegression(d, admin, START)).toEqual(first);
    expect(await startRegression(d, admin, { ...START, model: 'claude-haiku-5-5', suite: 'all' })).toEqual(first);
    expect(f.queue.messages).toHaveLength(0);

    for (const m of msgs) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    f.clock.advance({ minutes: 1 });
    const second = await startRegression(d, admin, START);
    expect(second.jobId).not.toBe(first.jobId);
    expect(f.queue.messages).toHaveLength(10);
  });
});

describe('runRegressionItem and the count', () => {
  it('9 hits and a proof_on_file on a routine case: hits 9, falseAlarms 1 and the case in failed', async () => {
    const { f, d } = world();
    fakeModel(f, { 'caso-02': (c) => argsFor('proof_on_file', c.snapshot()) });
    const { jobId } = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    for (const m of msgs) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);

    const r = await getRegression(d, admin, jobId);
    expect(r).toMatchObject({ model: MODEL, prompt: 'v2', suite: 'frozen', done: true });
    expect(r.runs).toEqual([{ hits: 9, falseAlarms: 1, failed: ['caso-02'], rescuedByVerifier: [] }]);

    // Forge delivers the same item again: it does not pay again or change the count
    const calls = f.llm.calls.length;
    for (const m of msgs) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    expect(f.llm.calls).toHaveLength(calls);
    expect((await getRegression(d, admin, jobId)).runs).toEqual(r.runs);
  });

  it('calls the requested model, with the new prompt and the evaluateEpic limits', async () => {
    const { f, d } = world();
    fakeModel(f);
    await startRegression(d, admin, { ...START, model: 'claude-haiku-5-5' });
    await drain(f);
    expect(f.llm.calls).toHaveLength(10);
    const first = suiteCases('frozen')[0]!;
    const expected = buildPrompt(first.snapshot(), [], LIMITS.maxInputChars);
    expect(f.llm.calls[0]).toEqual({ model: 'claude-haiku-5-5', system: expected.system, user: expected.user, maxOutputTokens: LIMITS.maxOutputTokens });
  });

  it('each call spends from the diag group and none from eval', async () => {
    const { f, d } = world();
    fakeModel(f);
    await startRegression(d, admin, START);
    await drain(f);
    expect(f.store.state.usage.get(`${DAY}|diag`)).toBe(10);
    expect(f.store.state.usage.get(`${DAY}|eval`)).toBeUndefined();
  });

  it('adds the tokens to the site usage and to the report', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect([r.inputTokens, r.outputTokens]).toEqual([10_000, 2_000]);
    expect(f.store.state.tokens).toEqual({ input: 10_000, output: 2_000 });
  });

  it('stores the model verdict before and after the verifier, and counts what the verifier rescued', async () => {
    const { f, d } = world();
    fakeModel(f, { 'caso-08': (c) => argsFor('proof_on_file', c.snapshot(), { invented: true }) });
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]).toEqual({ hits: 10, falseAlarms: 0, failed: [], rescuedByVerifier: ['caso-08'] });
    const item = r.items.find((i) => i.name === 'caso-08')!;
    expect(item).toMatchObject({ modelVerdict: 'proof_on_file', verdict: 'needs_answer', hit: true, error: null });
    expect(item.dropped.length).toBeGreaterThan(0);
  });

  it('a model error is retried once, with its own reservation', async () => {
    const { f, d } = world();
    fakeModel(f);
    f.llm.throws(new LlmError('failed', 'Forge LLM 429 RATE_LIMITED: slow down'));
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]!.hits).toBe(10);
    expect(f.llm.calls).toHaveLength(11);
    expect(f.store.state.usage.get(`${DAY}|diag`)).toBe(11);
    expect(r.items.find((i) => i.name === 'caso-01')!.attempts).toBe(2);
  });

  it('a rate-limited model (busy) waits and repeats the same model once', async () => {
    const { f, d } = world();
    fakeModel(f);
    const pause = REGRESSION_LIMITS.busyPauseMs;
    REGRESSION_LIMITS.busyPauseMs = 1;
    try {
      f.llm.throws(new LlmError('busy', 'Forge LLM 503 PROXY_SERVER_FAILURE: Too many requests'));
      const { jobId } = await startRegression(d, admin, START);
      await drain(f);
      const r = await getRegression(d, admin, jobId);
      expect(r.runs[0]!.hits).toBe(10);
      expect(new Set(f.llm.calls.map((c) => c.model))).toEqual(new Set([START.model]));
      expect(r.items.find((i) => i.name === 'caso-01')!.attempts).toBe(2);
    } finally {
      REGRESSION_LIMITS.busyPauseMs = pause;
    }
  });

  it('two errors in a row leave the case failed with the error', async () => {
    const { f, d } = world();
    fakeModel(f);
    f.llm.throws(new LlmError('failed', 'timeout')).throws(new LlmError('failed', 'timeout again'));
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]).toMatchObject({ hits: 9, failed: ['caso-01'] });
    expect(r.items[0]).toMatchObject({ name: 'caso-01', verdict: null, attempts: 2 });
    expect(r.items[0]!.error).toMatch(/timeout again/);
  });

  it('model_unavailable is not retried and does not try another model', async () => {
    const { f, d } = world();
    fakeModel(f);
    f.llm.throws(new LlmError('model_unavailable', 'claude-sonnet-9 is not available'));
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    expect(f.llm.calls).toHaveLength(10);
    expect(new Set(f.llm.calls.map((c) => c.model))).toEqual(new Set([MODEL]));
    const r = await getRegression(d, admin, jobId);
    expect(r.items[0]).toMatchObject({ attempts: 1, verdict: null });
    expect(r.items[0]!.error).toMatch(/model_unavailable/);
  });

  it('with no diag quota left it does not call the model and the case is failed', async () => {
    const { f, d } = world();
    fakeModel(f);
    f.store.state.usage.set('2026-01-01|diag', 900);
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    expect(f.llm.calls).toHaveLength(0);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]!.hits).toBe(0);
    expect(r.items.every((i) => i.error === 'budget_total')).toBe(true);
  });

  it('a response with an invalid shape counts as failed', async () => {
    const { f, d } = world();
    fakeModel(f, { 'caso-04': () => ({ verdict: 'needs_answer' }) });
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]!.failed).toEqual(['caso-04']);
    expect(r.items.find((i) => i.name === 'caso-04')).toMatchObject({ modelVerdict: 'needs_answer', verdict: null });
  });

  it('a routine backed only by invented quotes counts as failed, same as in evaluateEpic', async () => {
    const { f, d } = world();
    fakeModel(f, { 'caso-03': (c) => argsFor('routine', c.snapshot(), { invented: true }) });
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]!.failed).toEqual(['caso-03']);
    expect(r.items.find((i) => i.name === 'caso-03')!.error).toMatch(/not in the tickets/);
  });

  it('never throws: a job of another kind, an item out of range, the store down', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    f.queue.take();
    const seed = await f.store.createJobOnce('seed', 'PW', {});
    await expect(runRegressionItem(f, seed.id, 0)).resolves.toBeUndefined();
    await expect(runRegressionItem(f, jobId, 10)).resolves.toBeUndefined();
    await expect(runRegressionItem(f, jobId, -1)).resolves.toBeUndefined();
    await expect(runRegressionItem(f, 999, 0)).resolves.toBeUndefined();
    expect(f.llm.calls).toHaveLength(0);
    f.store.faults.fail('getJob');
    await expect(runRegressionItem(f, jobId, 0)).resolves.toBeUndefined();
    f.store.faults.fail('saveJobItem', { times: Infinity });
    await expect(runRegressionItem(f, jobId, 1)).resolves.toBeUndefined();
    f.store.faults.clear();
    f.store.faults.fail('reserveUsage');
    await expect(runRegressionItem(f, jobId, 2)).resolves.toBeUndefined();
  });

  it('a late message from an expired regression spends nothing and changes nothing', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    f.clock.advance({ minutes: 30 });
    const closed = await getRegression(d, admin, jobId);
    expect(closed.done).toBe(true);
    for (const m of msgs) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    expect(f.llm.calls).toHaveLength(0);
    expect(f.store.state.usage.get(`2026-12-08|diag`)).toBeUndefined();
    expect(await getRegression(d, admin, jobId)).toEqual(closed);
  });

  it('if saving the result fails, it saves it again anyway and never overwrites it with a failure', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    f.store.faults.fail('saveJobItem', { after: true });   // it saved, but the acknowledgement was lost
    await runRegressionItem(f, jobId, 0);
    f.store.faults.fail('saveJobItem');                     // it failed without saving
    await runRegressionItem(f, jobId, 1);
    for (const m of msgs.slice(2)) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    const r = await getRegression(d, admin, jobId);
    expect(r.runs[0]).toEqual({ hits: 10, falseAlarms: 0, failed: [], rescuedByVerifier: [] });
    expect(f.llm.calls).toHaveLength(10);
  });

  it('records progress on the job and closes it when done', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    for (const m of msgs.slice(0, 4)) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    expect(f.store.state.jobs.find((j) => j.id === jobId)).toMatchObject({ status: 'running', progress: '4 of 10' });
    for (const m of msgs.slice(4)) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    expect(f.store.state.jobs.find((j) => j.id === jobId)).toMatchObject({ status: 'done', progress: '10 of 10' });
  });
});

describe('the baseline with the original prompt', () => {
  it('sends the original prompt as is with runText and scores it like the original scoring script', async () => {
    const { f, d } = world();
    const sheetWord: Record<Verdict, string> = { proof_on_file: 'califica', routine: 'no_califica', needs_answer: 'falta_prueba' };
    f.llm.answerText((req) => {
      const c = FROZEN_BY_PROMPT.get(req.prompt);
      if (!c) throw new Error('unknown prompt');
      if (c.name === 'caso-03') return '{"id": "caso-03", "veredicto": "califica"}';
      if (c.name === 'caso-05') return 'I cannot decide.';
      return `\`\`\`json\n{"id": "${c.name}", "veredicto": "${sheetWord[c.expected[0]!]}", "motivo": "m", "citas": [], "preguntas": []}\n\`\`\``;
    });
    const { jobId } = await startRegression(d, admin, { ...START, prompt: 'original' });
    await drain(f);
    expect(f.llm.calls).toHaveLength(0);
    expect(f.llm.textCalls).toHaveLength(10);
    const first = suiteCases('frozen')[0]!;
    expect(f.llm.textCalls[0]).toEqual({ model: MODEL, prompt: originalPrompt(first.frozen!), maxOutputTokens: LIMITS.maxOutputTokens });

    const r = await getRegression(d, admin, jobId);
    expect(r).toMatchObject({ prompt: 'original', suite: 'frozen', done: true });
    expect(r.runs).toEqual([{ hits: 8, falseAlarms: 1, failed: ['caso-03', 'caso-05'], rescuedByVerifier: [] }]);
    expect(r.items.find((i) => i.name === 'caso-05')!.error).toMatch(/Could not read the verdict/);
    expect(f.store.state.usage.get(`${DAY}|diag`)).toBe(10);
  });
});

describe('getRegression', () => {
  it('counts adversarial and sample cases over what was planned, across all runs', async () => {
    const { f, d } = world();
    fakeModel(f, { 'adv-02': (c) => argsFor('proof_on_file', c.snapshot()) });
    const { jobId } = await startRegression(d, admin, { ...START, suite: 'all', runs: 2 });
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.done).toBe(true);
    expect(r.runs).toEqual([
      { hits: 10, falseAlarms: 0, failed: ['adv-02'], rescuedByVerifier: [] },
      { hits: 10, falseAlarms: 0, failed: ['adv-02'], rescuedByVerifier: [] },
    ]);
    expect(r.adversarial).toEqual({ hits: 4, of: 6 });
    expect(r.sample).toEqual({ hits: 12, of: 12 });
    expect(r.items.filter((i) => i.falseAlarm).map((i) => `${i.run}:${i.name}`)).toEqual(['1:adv-02', '2:adv-02']);
  });

  it('a suite without sample cases reports sample as 0 of 0', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    await drain(f);
    const r = await getRegression(d, admin, jobId);
    expect(r.sample).toEqual({ hits: 0, of: 0 });
    expect(r.adversarial).toEqual({ hits: 0, of: 0 });
  });

  it('while it runs, done is false and it counts only what finished', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    for (const m of msgs.slice(0, 5)) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    const r = await getRegression(d, admin, jobId);
    expect(r.done).toBe(false);
    expect(r.runs[0]).toEqual({ hits: 5, falseAlarms: 0, failed: [], rescuedByVerifier: [] });
    expect([r.completed, r.planned]).toEqual([5, 10]);
  });

  it('after the deadline, an item that never finished counts as lost and the regression ends', async () => {
    const { f, d } = world();
    fakeModel(f);
    const { jobId } = await startRegression(d, admin, START);
    const msgs = f.queue.take();
    for (const m of msgs.slice(0, 8)) if (m.msg.t === 'job') await runRegressionItem(f, m.msg.jobId, m.msg.item);
    await f.store.claimJobItem(jobId, 8);   // taken by a delivery that died
    expect((await getRegression(d, admin, jobId)).done).toBe(false);
    f.clock.advance({ minutes: 30 });
    const r = await getRegression(d, admin, jobId);
    expect(r.done).toBe(true);
    expect(r.runs[0]).toMatchObject({ hits: 8, failed: ['caso-09', 'caso-10'] });
    expect(r.items.find((i) => i.name === 'caso-10')!.error).toMatch(/never finished/);
    // and another one can now start
    expect((await startRegression(d, admin, START)).jobId).not.toBe(jobId);
  });

  it('NOT_FOUND for anything that is not a regression', async () => {
    const { f, d } = world();
    const seed = await f.store.createJobOnce('seed', 'PW', {});
    const selftest = await f.store.createJobOnce('regression', 'SELFTEST-1', null);
    await startRegression(d, admin, START);
    const index = f.store.state.jobs.find((j) => j.key === 'index')!;
    for (const id of [seed.id, selftest.id, index.id, 999, '1' as unknown as number]) {
      expect(await code(getRegression(d, admin, id)), String(id)).toBe('NOT_FOUND');
    }
  });

  it('only an admin, and only with diagnostics on', async () => {
    const { d } = world();
    const { jobId } = await startRegression(d, admin, START);
    expect(await code(getRegression(d, makeViewer({ projects: ['PW'] }), jobId))).toBe('FORBIDDEN');
    expect(await code(getRegression({ ...d, diagnosticsEnabled: false }, admin, jobId))).toBe('FORBIDDEN');
  });
});

describe('getDiagnostics', () => {
  it('fixed models, pause, usage, the last visible error and the last regression', async () => {
    const { f, d } = world();
    fakeModel(f);
    await f.store.upsertComponent(newComponent('PW-1500', { state: 'error', lastError: 'Could not evaluate: timeout' }));
    await f.store.upsertComponent(newComponent('AA-9', { state: 'error', lastError: 'secret project' }));
    await startRegression(d, admin, START);
    await drain(f);
    f.clock.advance({ minutes: 1 });
    const { jobId } = await startRegression(d, admin, { ...START, model: 'claude-haiku-5-5' });
    await drain(f);

    const diag = await getDiagnostics(d, admin);
    expect(diag.models).toEqual(MODELS);
    expect(diag.paused).toBe(EVALUATION_PAUSED);
    expect(diag.usage).toEqual(await f.store.usageSummary(DAY));
    expect(diag.usage.diagTotal).toBe(20);
    expect(diag.lastError).toBe('PW-1500: Could not evaluate: timeout');
    expect(diag.lastRegression).toEqual(await getRegression(d, admin, jobId));
    expect(diag.lastRegression!.model).toBe('claude-haiku-5-5');
  });

  it('with no regressions or errors, both null', async () => {
    const { d } = world();
    const diag = await getDiagnostics(d, admin);
    expect(diag.lastRegression).toBeNull();
    expect(diag.lastError).toBeNull();
  });

  it('only an admin, and only with diagnostics on', async () => {
    const { d } = world();
    expect(await code(getDiagnostics(d, makeViewer({ projects: ['PW'] })))).toBe('FORBIDDEN');
    expect(await code(getDiagnostics({ ...d, diagnosticsEnabled: false }, admin))).toBe('FORBIDDEN');
  });
});
