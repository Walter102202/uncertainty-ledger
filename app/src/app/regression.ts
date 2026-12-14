// The regression inside Forge, and diagnostics. Checks the release bar: 3 runs in a row with 10 of 10
// and zero false alarms, with the fixed model, plus the 3 adversarial cases and the 6 sample data expectations.
//
// startRegression creates a job and queues one item per case and run, 6 per minute (Forge LLM's tokens per
// minute), in parallel batches so as not to exceed the resolver's 25 s. Only one regression at a time, with no races: each
// one is created with the key 'after:<previous id>', and createJobOnce lets only one request create the next one.
// runRegressionItem is run by the consumer: if the regression failed or expired it does nothing; otherwise it takes the item with
// claimJobItem (if Forge delivers it twice, the second one does not pay), reserves each call in the 'diag' group (it does not touch
// the users' limits), and never throws.
// The new prompt ('v2') goes through the same path as evaluateEpic: buildPrompt, up to two attempts, verifyEvaluation and
// the same invented-quotes rule. The baseline ('original') sends the prompt of the original 2026-12-06 test with runText
// and reads the verdict the same way that test's counting script did.
//
// How it counts (the original test's pass rule): a hit is the expected result; a false alarm is proof_on_file where
// the answer sheet says no_califica or falta_prueba. runs[i].hits and runs[i].falseAlarms count the 10 frozen cases of that run;
// runs[i].failed and runs[i].rescuedByVerifier name any case of that run (frozen, adversarial or sample).
// adversarial and sample add up all runs, against what was planned.
//
// Admins only, and only if the UL_DIAGNOSTICS environment variable is 1: an admin of another site could
// call the resolver from the browser even if the UI does not show the section, and every run costs the app owner money.
import { LlmError } from '../ports';
import type { Deps } from '../ports';
import type { Diagnostics, Job, RegressionReport, Suite, Verdict, Viewer } from '../core/types';
import { EVALUATION_PAUSED, MODELS } from '../core/ai/models';
import { buildPrompt } from '../core/ai/prompt';
import { verifyEvaluation } from '../core/ai/verify';
import { originalPrompt, readOriginalVerdict, suiteCases, type RegressionCase, type RegressionSet } from '../regression/material';
import { AppError, canSeeProject, requireAdmin } from './access';
import { INVENTED_QUOTES, LIMITS, message, onlyInventedQuotes } from './evaluateEpic';
import { listAppComponents } from './components';

/** Diagnostics deps: the entry point sets diagnosticsEnabled = diagnosticsOn(process.env) */
export type DiagDeps = Deps & { diagnosticsEnabled: boolean };

export const REGRESSION_LIMITS = {
  /** Runs per regression. With the 'all' suite that is 90 items: the last one goes out at 14 minutes, within the 15 the queue allows */
  maxRuns: 5,
  /** Items sent per minute */
  perMinute: 6,
  /** Attempts per item, each with its own reservation, like evaluateEpic */
  attempts: 2,
  /** Wait before retrying an item whose model was rate limited (LlmError busy). The queue allows 900 seconds per message */
  busyPauseMs: 20_000,
  /** After the last item's delay plus this, whatever has not finished counts as lost */
  graceMinutes: 20,
  /** Messages queued at once */
  pushBatch: 10,
};

export interface RegressionItemResult {
  run: number; set: RegressionSet; name: string;
  /** The results that count as a hit */
  expected: Verdict[];
  /** What the model said, before the verifier. In the baseline, the verdict in the text */
  modelVerdict: Verdict | null;
  /** The final result, after the verifier. null if the item failed */
  verdict: Verdict | null;
  error: string | null;
  /** The evaluation's reason, or the start of the text in the baseline */
  reason: string | null;
  /** Quotes the verifier dropped (up to 4) */
  dropped: string[];
  /** Model calls made */
  attempts: number;
  inputTokens: number; outputTokens: number;
  at: string;
}
export type RegressionItemView = RegressionItemResult & { item: number; hit: boolean; falseAlarm: boolean; rescuedByVerifier: boolean };
/** RegressionReport plus each case's detail, to compare case by case with the baseline. error: why it ended early (could not be queued) */
export type RegressionDetail = RegressionReport & { startedAt: string; planned: number; completed: number; error: string | null; items: RegressionItemView[] };

const SUITES: Suite[] = ['frozen', 'adversarial', 'sample', 'all'];
const VERDICTS: Verdict[] = ['proof_on_file', 'routine', 'needs_answer'];
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,99}$/;
const INDEX_KEY = 'index';
const MAX_INDEX = 50;
/** How many finished regressions missing from the index are followed along the 'after:' chain before giving up */
const MAX_HOPS = 50;
const LOST = 'Lost: the item never finished.';
const QUEUE_FAILED = 'Could not queue the regression. Try again.';

interface RegressionJobData { model: string; prompt: 'original' | 'v2'; suite: Suite; runs: number; planned: number; startedAt: string }
interface IndexData { index: true; jobs: number[] }

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const day = (now: string): string => now.slice(0, 10);
const bad = (msg: string): AppError => new AppError('BAD_INPUT', msg);

function isRegressionData(x: unknown): x is RegressionJobData {
  return isObject(x) && typeof x['model'] === 'string' && (x['prompt'] === 'original' || x['prompt'] === 'v2')
    && SUITES.includes(x['suite'] as Suite) && Number.isInteger(x['runs']) && Number.isInteger(x['planned'])
    && typeof x['startedAt'] === 'string';
}
const isIndex = (x: unknown): x is IndexData => isObject(x) && x['index'] === true && Array.isArray(x['jobs']);

/** True only if UL_DIAGNOSTICS is exactly '1' */
export function diagnosticsOn(env: Record<string, string | undefined>): boolean {
  return env['UL_DIAGNOSTICS'] === '1';
}

function requireDiagnostics(v: Viewer, d: DiagDeps): void {
  requireAdmin(v);
  if (d.diagnosticsEnabled !== true) throw new AppError('FORBIDDEN', 'Diagnostics are off on this site.');
}

// ---- a regression's plan

function checkStart(o: unknown): Omit<RegressionJobData, 'planned' | 'startedAt'> {
  if (!isObject(o)) throw bad('Missing regression settings.');
  const { model, runs, prompt, suite } = o;
  if (typeof model !== 'string' || !MODEL_ID.test(model)) throw bad('Model must be a Forge LLM model id, such as claude-haiku-5-5.');
  // Never Opus on Forge (decided 2026-12-09): it costs eight times Haiku and is not needed for 10 of 10
  if (/opus/i.test(model)) throw bad('Opus models are not used in this app. Pick Haiku or Sonnet.');
  if (typeof runs !== 'number' || !Number.isInteger(runs) || runs < 1 || runs > REGRESSION_LIMITS.maxRuns) throw bad(`Runs must be a whole number from 1 to ${REGRESSION_LIMITS.maxRuns}.`);
  if (prompt !== 'original' && prompt !== 'v2') throw bad('Prompt must be original or v2.');
  if (!SUITES.includes(suite as Suite)) throw bad('Suite must be frozen, adversarial, sample or all.');
  if (prompt === 'original' && suite !== 'frozen') throw bad('The original prompt runs only the frozen suite.');
  return { model, runs, prompt, suite: suite as Suite };
}

const delayOf = (item: number): number => Math.floor(item / REGRESSION_LIMITS.perMinute) * 60;

function deadline(data: RegressionJobData): number {
  return Date.parse(data.startedAt) + (delayOf(Math.max(0, data.planned - 1)) + REGRESSION_LIMITS.graceMinutes * 60) * 1000;
}

interface ItemSpec { run: number; c: RegressionCase }
function specOf(data: RegressionJobData, item: number): ItemSpec | null {
  if (!Number.isInteger(item) || item < 0 || item >= data.planned) return null;
  const cases = suiteCases(data.suite);
  const c = cases[item % cases.length];
  return c ? { run: Math.floor(item / cases.length) + 1, c } : null;
}

// ---- the index: the regressions in order, to know which is the latest (StorePort does not list jobs).
// What ensures "one at a time" is not the index but the chain: the regression after N is created with the key
// 'after:N', so of two requests that saw the same N only one creates it. The index is the shortcut to the
// latest one and what getDiagnostics reads; if a write was lost, startRegression follows the chain from there.

async function readIndex(d: Deps): Promise<{ id: number; jobs: number[] }> {
  const { id } = await d.store.createJobOnce('regression', INDEX_KEY, { index: true, jobs: [] } satisfies IndexData);
  const job = await d.store.getJob(id);
  return { id, jobs: isIndex(job?.data) ? job.data.jobs.filter((j): j is number => Number.isInteger(j)) : [] };
}

async function regressionJob(d: Deps, jobId: unknown): Promise<{ job: Job; data: RegressionJobData } | null> {
  if (typeof jobId !== 'number' || !Number.isInteger(jobId)) return null;
  const job = await d.store.getJob(jobId);
  return job && job.kind === 'regression' && isRegressionData(job.data) ? { job, data: job.data } : null;
}

// ---- use cases

/** Starts a regression. If one is running, returns that one and queues nothing */
export async function startRegression(d: DiagDeps, v: Viewer, o: { model: string; runs: number; prompt: 'original' | 'v2'; suite: Suite }): Promise<{ jobId: number }> {
  requireDiagnostics(v, d);
  const settings = checkStart(o);
  const index = await readIndex(d);
  const planned = suiteCases(settings.suite).length * settings.runs;
  const data: RegressionJobData = { ...settings, planned, startedAt: d.clock.now() };

  const followed: number[] = [];
  let previous = index.jobs[index.jobs.length - 1] ?? 0;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const before = previous === 0 ? null : await regressionJob(d, previous);
    if (before && !(await report(d, before.job, before.data)).done) return { jobId: before.job.id };
    const { id, created } = await d.store.createJobOnce('regression', `after:${previous}`, data);
    if (created) {
      await launch(d, index, [...followed, id], data, id);
      return { jobId: id };
    }
    // Another request already created the next one: if it is running, that is it; if it finished, follow the chain
    followed.push(id);
    previous = id;
  }
  throw new AppError('BUSY', 'Could not find the latest regression. Try again.');
}

/** Records the regression in the index and queues it in parallel batches. If anything fails, marks it failed and throws */
async function launch(d: Deps, index: { id: number; jobs: number[] }, add: number[], data: RegressionJobData, id: number): Promise<void> {
  try {
    const jobs = [...new Set([...index.jobs, ...add])].slice(-MAX_INDEX);
    await d.store.updateJob(index.id, { status: 'done', data: { index: true, jobs } satisfies IndexData });
    await d.store.updateJob(id, { status: 'running', progress: `0 of ${data.planned}`, error: null });
    for (let k = 0; k < data.planned; k += REGRESSION_LIMITS.pushBatch) {
      const batch = Array.from({ length: Math.min(REGRESSION_LIMITS.pushBatch, data.planned - k) }, (_, i) => k + i);
      await Promise.all(batch.map((item) => d.queue.push({ t: 'job', jobId: id, item }, { delaySeconds: delayOf(item), serialKey: null })));
    }
  } catch (e) {
    try { await d.store.updateJob(id, { status: 'failed', error: QUEUE_FAILED }); } catch { /* it expires on its own at its deadline */ }
    throw e;
  }
}

/** For the queue consumer: runs one case of one run and saves its result. Never throws */
export async function runRegressionItem(d: Deps, jobId: number, item: number): Promise<void> {
  try {
    const found = await regressionJob(d, jobId);
    if (!found || closed(d, found.job, found.data)) return;
    const spec = specOf(found.data, item);
    if (!spec || !(await d.store.claimJobItem(jobId, item))) return;

    const result = await runCase(d, found.data, spec);
    // If it fails, the same thing is saved again: the first write may have landed and is not overwritten with a failure
    try {
      await d.store.saveJobItem(jobId, item, result);
    } catch {
      await d.store.saveJobItem(jobId, item, result);
    }
    const completed = (await d.store.listJobItems(jobId)).length;
    const progress = `${completed} of ${found.data.planned}`;
    await d.store.updateJob(jobId, completed >= found.data.planned ? { status: 'done', progress } : { progress });
  } catch {
    // A queue consumer never throws: Forge would retry for 24 hours and each retry would pay for the model
  }
}

/** A regression's report: what has finished so far, or everything if it is done or past its deadline */
export async function getRegression(d: DiagDeps, v: Viewer, jobId: number): Promise<RegressionDetail> {
  requireDiagnostics(v, d);
  const found = await regressionJob(d, jobId);
  if (!found) throw new AppError('NOT_FOUND', 'Regression not found.');
  return report(d, found.job, found.data);
}

/** The Diagnostics section of the admin page */
export async function getDiagnostics(d: DiagDeps, v: Viewer): Promise<Diagnostics> {
  requireDiagnostics(v, d);
  const usage = await d.store.usageSummary(day(d.clock.now()));
  const failing = [...(await listAppComponents(d.store, 'real')), ...(await listAppComponents(d.store, 'sample'))]
    .filter((c) => c.state === 'error' && c.lastError && canSeeProject(v, c.projectKey))
    .sort((a, b) => (a.epic < b.epic ? -1 : a.epic > b.epic ? 1 : 0));
  const index = await readIndex(d);
  const last = index.jobs.length > 0 ? await regressionJob(d, index.jobs[index.jobs.length - 1]) : null;
  return {
    models: { ...MODELS }, paused: EVALUATION_PAUSED, usage,
    lastError: failing[0] ? `${failing[0].epic}: ${failing[0].lastError}` : null,
    lastRegression: last ? await report(d, last.job, last.data) : null,
  };
}

// ---- one item

function emptyResult(spec: ItemSpec, now: string): RegressionItemResult {
  return {
    run: spec.run, set: spec.c.set, name: spec.c.name, expected: [...spec.c.expected],
    modelVerdict: null, verdict: null, error: null, reason: null, dropped: [], attempts: 0, inputTokens: 0, outputTokens: 0, at: now,
  };
}

async function runCase(d: Deps, data: RegressionJobData, spec: ItemSpec): Promise<RegressionItemResult> {
  const r = emptyResult(spec, d.clock.now());
  try {
    if (data.prompt === 'original') await runOriginal(d, data.model, spec, r);
    else await runV2(d, data.model, spec, r);
  } catch (e) {
    r.verdict = null;
    r.error = message(e);
  }
  r.at = d.clock.now();
  return r;
}

/**
 * Up to two attempts, each with its own reservation in 'diag'. model_unavailable is not retried; busy (the model is rate limited)
 * waits REGRESSION_LIMITS.busyPauseMs before retrying, and does not switch models: the regression measures the requested model.
 * Leaves the error in r if there was no response
 */
async function callModel<T extends { inputTokens: number; outputTokens: number }>(d: Deps, r: RegressionItemResult, call: () => Promise<T>): Promise<T | null> {
  for (let attempt = 1; attempt <= REGRESSION_LIMITS.attempts; attempt++) {
    const reserved = await d.store.reserveUsage(day(d.clock.now()), 'diag');
    if (reserved !== 'ok') { r.error = reserved === 'day' ? 'budget_day' : 'budget_total'; return null; }
    r.attempts = attempt;
    try {
      const out = await call();
      r.error = null;
      r.inputTokens += out.inputTokens;
      r.outputTokens += out.outputTokens;
      try { await d.store.addTokens(day(d.clock.now()), out.inputTokens, out.outputTokens); } catch { /* the report still counts them */ }
      return out;
    } catch (e) {
      r.error = e instanceof LlmError ? `${e.kind}: ${message(e)}` : message(e);
      if (e instanceof LlmError && e.kind === 'model_unavailable') return null;
      if (e instanceof LlmError && e.kind === 'busy' && attempt < REGRESSION_LIMITS.attempts && REGRESSION_LIMITS.busyPauseMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, REGRESSION_LIMITS.busyPauseMs));
      }
    }
  }
  return null;
}

const verdictOf = (args: unknown): Verdict | null =>
  (isObject(args) && VERDICTS.includes(args['verdict'] as Verdict) ? (args['verdict'] as Verdict) : null);

async function runV2(d: Deps, model: string, spec: ItemSpec, r: RegressionItemResult): Promise<void> {
  const s = spec.c.snapshot();
  const prompt = buildPrompt(s, spec.c.links(), LIMITS.maxInputChars);
  const out = await callModel(d, r, () => d.llm.run({ model, system: prompt.system, user: prompt.user, maxOutputTokens: LIMITS.maxOutputTokens }));
  if (!out) return;
  r.modelVerdict = verdictOf(out.args);
  let ev: ReturnType<typeof verifyEvaluation>;
  try {
    ev = verifyEvaluation(out.args, s);
  } catch (e) {
    r.error = `The model's answer was not valid: ${message(e)}`;
    return;
  }
  r.reason = clip(ev.reason, 600);
  r.dropped = ev.dropped.slice(0, 4).map((q) => clip(`${q.issue}: ${q.text}`, 200));
  // The same rule as evaluateEpic: a result that rests on quotes and has none left is not shown
  if (onlyInventedQuotes(ev)) {
    r.error = INVENTED_QUOTES;
    return;
  }
  r.verdict = ev.verdict;
}

async function runOriginal(d: Deps, model: string, spec: ItemSpec, r: RegressionItemResult): Promise<void> {
  const frozen = spec.c.frozen;
  if (!frozen) { r.error = 'The original prompt runs only frozen cases.'; return; }
  const out = await callModel(d, r, () => d.llm.runText({ model, prompt: originalPrompt(frozen), maxOutputTokens: LIMITS.maxOutputTokens }));
  if (!out) return;
  r.reason = clip(out.text.trim(), 600);
  try {
    r.verdict = readOriginalVerdict(out.text);
    r.modelVerdict = r.verdict;
  } catch (e) {
    r.error = `Could not read the verdict: ${message(e)}`;
  }
}

// ---- the report

function viewOf(item: number, r: RegressionItemResult): RegressionItemView {
  const hit = r.verdict !== null && r.expected.includes(r.verdict);
  return {
    ...r, item, hit,
    falseAlarm: r.verdict === 'proof_on_file' && !r.expected.includes('proof_on_file'),
    rescuedByVerifier: hit && r.modelVerdict !== null && !r.expected.includes(r.modelVerdict),
  };
}

/** A closed regression runs nothing more: it failed to queue, finished, or passed its deadline */
function closed(d: Deps, job: Job, data: RegressionJobData): boolean {
  return job.status === 'failed' || job.status === 'done' || Date.parse(d.clock.now()) > deadline(data);
}

async function report(d: Deps, job: Job, data: RegressionJobData): Promise<RegressionDetail> {
  const saved = new Map((await d.store.listJobItems(job.id)).map((i) => [i.item, i.result as RegressionItemResult]));
  const failed = job.status === 'failed';
  const expired = failed || Date.parse(d.clock.now()) > deadline(data);
  const missing = failed ? (job.error ?? QUEUE_FAILED) : LOST;
  const items: RegressionItemView[] = [];
  const planned = { sample: 0, adversarial: 0 };
  for (let k = 0; k < data.planned; k++) {
    const spec = specOf(data, k);
    if (spec?.c.set === 'sample') planned.sample++;
    if (spec?.c.set === 'adversarial') planned.adversarial++;
    const r = saved.get(k) ?? (expired && spec ? { ...emptyResult(spec, data.startedAt), error: missing } : null);
    if (r) items.push(viewOf(k, r));
  }
  const runs = Array.from({ length: data.runs }, (_, i) => {
    const inRun = items.filter((it) => it.run === i + 1);
    return {
      hits: inRun.filter((it) => it.set === 'frozen' && it.hit).length,
      falseAlarms: inRun.filter((it) => it.set === 'frozen' && it.falseAlarm).length,
      failed: inRun.filter((it) => !it.hit).map((it) => it.name),
      rescuedByVerifier: inRun.filter((it) => it.rescuedByVerifier).map((it) => it.name),
    };
  });
  const hitsIn = (set: RegressionSet) => items.filter((it) => it.set === set && it.hit).length;
  return {
    model: data.model, prompt: data.prompt, suite: data.suite, runs,
    sample: { hits: hitsIn('sample'), of: planned.sample },
    adversarial: { hits: hitsIn('adversarial'), of: planned.adversarial },
    inputTokens: items.reduce((n, it) => n + it.inputTokens, 0),
    outputTokens: items.reduce((n, it) => n + it.outputTokens, 0),
    done: items.length >= data.planned,
    startedAt: data.startedAt, planned: data.planned, completed: saved.size, error: failed ? (job.error ?? QUEUE_FAILED) : null, items,
  };
}
