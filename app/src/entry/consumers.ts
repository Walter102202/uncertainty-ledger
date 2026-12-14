// The queue consumer: handles each QueueMsg inside a try that never lets an error out.
// Forge retries a consumer that throws for 24 hours or more, and each retry would pay for the model again.
// evaluate → evaluateEpic; job → by Job.kind: seed → runSeedJob, hours → runHoursJob, regression → runRegressionItem;
// migrate → runMigrations; sweep → sweep.
// Everything that is dropped or fails goes to the log with what it was: the epic and the reason, or the job and its item. A job
// that cannot be read before dispatch, or has an unknown kind, is marked failed (if possible): it does not stay queued.
import { runMigrations } from '../adapters/forge/migrations';
import { describeMsg } from '../adapters/forge/queue';
import { evaluateEpic, message, sweep } from '../app/evaluateEpic';
import { runHoursJob } from '../app/freeze';
import { runSeedJob } from '../app/seedSample';
import type { AppDeps } from '../app/wiring';
import type { EvalReason, Job, QueueMsg } from '../core/types';
import type { Deps } from '../ports';
import { runRegressionItem } from '../app/regression';

export interface Work {
  evaluateEpic(d: Deps, epic: string, reason: EvalReason, requestId?: string): Promise<unknown>;
  sweep(d: Deps): Promise<unknown>;
  runSeedJob(d: AppDeps, jobId: number): Promise<void>;
  runHoursJob(d: AppDeps, jobId: number, item: number): Promise<void>;
  runRegressionItem(d: Deps, jobId: number, item: number): Promise<void>;
  runMigrations(): Promise<void>;
}
export const WORK: Work = { evaluateEpic, sweep, runSeedJob, runHoursJob, runRegressionItem, runMigrations };

const REASONS: readonly EvalReason[] = ['event', 'answer', 'manual', 'seed', 'dirty', 'links'];
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/** The event body as a QueueMsg, or null if it is not one of the four */
export function parseQueueMsg(body: unknown): QueueMsg | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  switch (b.t) {
    case 'evaluate': {
      if (typeof b.epic !== 'string' || b.epic === '' || !REASONS.includes(b.reason as EvalReason)) return null;
      // The request id of an `Evaluate now`: with it, a repeated delivery does not pay for another evaluation
      const requestId = typeof b.requestId === 'string' && b.requestId !== '' && b.requestId.length <= 64 ? b.requestId : undefined;
      return { t: 'evaluate', epic: b.epic, reason: b.reason as EvalReason, ...(requestId !== undefined ? { requestId } : {}) };
    }
    case 'job':
      return isCount(b.jobId) && isCount(b.item) ? { t: 'job', jobId: b.jobId, item: b.item } : null;
    case 'migrate':
      return { t: 'migrate' };
    case 'sweep':
      return { t: 'sweep' };
    default:
      return null;
  }
}

/** What the viewer sees for a job the consumer marked failed (getJob shows it as is) */
export const JOB_NOT_STARTED = 'Could not continue. Try again.';

async function markFailed(d: AppDeps, jobId: number, where: string): Promise<void> {
  try {
    await d.store.updateJob(jobId, { status: 'failed', error: JOB_NOT_STARTED });
  } catch (e) {
    console.error(`queue: ${where} could not be marked failed: ${message(e)}`);
  }
}

async function runJob(d: AppDeps, jobId: number, item: number, w: Work): Promise<void> {
  const where = `job ${jobId} item ${item}`;
  let job: Job | null;
  try {
    job = await d.store.getJob(jobId);
  } catch (e) {
    console.error(`queue: ${where} failed before dispatch: ${message(e)}`);
    await markFailed(d, jobId, where);
    return;
  }
  if (!job) {
    console.error(`queue: ${where} dropped: job not found`);
    return;
  }
  const kind: string = job.kind;
  const run = kind === 'seed' ? () => w.runSeedJob(d, jobId)
    : kind === 'hours' ? () => w.runHoursJob(d, jobId, item)
      : kind === 'regression' ? () => w.runRegressionItem(d, jobId, item)
        : null;
  if (!run) {
    console.error(`queue: ${where} dropped: unknown kind ${kind}`);
    await markFailed(d, jobId, where);
    return;
  }
  try {
    await run();
  } catch (e) {
    console.error(`queue: ${kind} ${where} failed: ${message(e)}`);
  }
}

async function dispatch(getDeps: () => AppDeps, msg: QueueMsg, w: Work): Promise<void> {
  if (msg.t === 'migrate') { await w.runMigrations(); return; }
  const d = getDeps();
  if (msg.t === 'evaluate') {
    await (msg.requestId !== undefined ? w.evaluateEpic(d, msg.epic, msg.reason, msg.requestId) : w.evaluateEpic(d, msg.epic, msg.reason));
    return;
  }
  if (msg.t === 'sweep') { await w.sweep(d); return; }
  await runJob(d, msg.jobId, msg.item, w);
}

/** Handles a queue message. Never throws: what fails goes to the log and is recovered by sweep or the next click */
export async function consume(getDeps: () => AppDeps, body: unknown, w: Work = WORK): Promise<void> {
  const msg = parseQueueMsg(body);
  if (!msg) {
    console.error('queue: ignored a message that is not a QueueMsg');
    return;
  }
  try {
    await dispatch(getDeps, msg, w);
  } catch (e) {
    console.error(`queue: ${describeMsg(msg)} failed: ${message(e)}`);
  }
}
