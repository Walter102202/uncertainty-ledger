// Load sample data. One load per project, which can be resumed.
// It does not enable the project or change the fiscal year or the real rates: sample data has its own view.
// Who writes the load: the resolver only creates and queues it; the consumer writes the progress, and what the
// UI sees is computed on read (seedView), from the state of the three epics and their `verdict` rows.
import type { SampleProgress } from '../ports';
import type { Component, Job, Person, SampleEpic, Viewer } from '../core/types';
import { PARCELWISE } from '../core/sample/parcelwise';
import { AppError, MSG, canSeeProject, forbidden, requireAdmin, requireAmounts } from './access';
import { NOSTART_MS, STALL_MS, hoursJobView, ms, seesWholeHoursJob, type JobView } from './freeze';
import type { AppDeps } from './wiring';
import { listAppComponents } from './components';

const EPIC_REFS: SampleEpic['ref'][] = ['planner', 'chat', 'eta'];
const LOAD_FAILED = 'Could not load sample data. Try again.';

interface SeedJobData {
  projectKey: string;
  /** whoever loaded the sample data: the tickets' assignee, so the question reaches the person who will answer it */
  assignee: Person;
  progress: SampleProgress;
  /** keys of the planner, chat and eta epics, once they exist */
  epics: string[] | null;
  /** when the load was created; the resolver writes it only once */
  createdAt: string;
  /** last time the consumer made progress; null if it never started */
  touchedAt: string | null;
}

const totalTickets = (): number => PARCELWISE.epics.reduce((n, e) => n + 1 + e.issues.length, 0);

const STOPPED: Partial<Record<Component['state'], string>> = {
  error: 'Evaluation failed for {n}. Try again.',
  budget_day: 'Daily evaluation limit reached. It resets tomorrow.',
  budget_total: 'This site reached its evaluation limit.',
};

/** What the UI sees of a load. Writes nothing */
async function seedView(d: AppDeps, job: Job): Promise<JobView> {
  const data = job.data as SeedJobData;
  const now = ms(d.clock.now());
  let last = Math.max(ms(data.createdAt), data.touchedAt ? ms(data.touchedAt) : 0);

  if (data.epics && job.status === 'running') {
    const [comps, verdictRows] = await Promise.all([
      Promise.all(data.epics.map((e) => d.store.getComponent(e))),
      Promise.all(data.epics.map((e) => d.store.findLedger({ epic: e, kind: 'verdict', limit: 1 }))),
    ]);
    // Each new result counts as progress
    for (const r of verdictRows.flat()) last = Math.max(last, ms(r.capturedAt));
    const k = comps.filter((c) => c?.verdict).length;
    const progress = `Evaluating (${k} of ${data.epics.length})`;
    // If any epic's last evaluation ended in an error or a limit, it is not ready even if it has an earlier result
    const stopped = comps.filter((c): c is Component => !!c && STOPPED[c.state] !== undefined);
    if (stopped.length > 0) {
      const n = stopped.length;
      return { status: 'failed', progress, error: STOPPED[stopped[0]!.state]!.replace('{n}', `${n} ${n === 1 ? 'epic' : 'epics'}`) };
    }
    if (k === data.epics.length) return { status: 'done', progress: 'Ready', error: null };
    if (now - last > STALL_MS) return { status: 'failed', progress, error: 'Loading sample data stopped. Try again.' };
    return { status: 'running', progress, error: null };
  }
  if (job.status === 'failed' || job.status === 'done') return { status: job.status, progress: job.progress, error: job.error };
  if (data.touchedAt === null) {
    if (now - last > NOSTART_MS) return { status: 'failed', progress: job.progress, error: 'Could not start loading sample data. Try again.' };
    return { status: 'queued', progress: job.progress, error: null };
  }
  if (now - last > STALL_MS) return { status: 'failed', progress: job.progress, error: 'Loading sample data stopped. Try again.' };
  return { status: job.status, progress: job.progress, error: null };
}

async function enqueue(d: AppDeps, jobId: number, projectKey: string): Promise<void> {
  await d.queue.push({ t: 'job', jobId, item: 0 }, { delaySeconds: 0, serialKey: `seed:${projectKey}` });
}

/** A click on `Load sample data`. Admins only, only projects with the Epic type. Creates the load or queues it again; never writes it */
export async function startSeed(d: AppDeps, v: Viewer, a: { projectKey: string }): Promise<{ jobId: number }> {
  requireAdmin(v);
  const project = (await d.jira.listProjects()).find((p) => p.key === a.projectKey);
  if (!project) throw forbidden();
  if (!project.hasEpicType) throw new AppError('NO_EPIC_TYPE', MSG.noEpicType);
  const elsewhere = (await listAppComponents(d.store, 'sample')).find((c) => c.projectKey !== project.key);
  if (elsewhere) {
    const where = canSeeProject(v, elsewhere.projectKey) ? elsewhere.projectKey : 'another project';
    throw new AppError('SAMPLE_ELSEWHERE', `Sample data is already loaded in ${where}.`);
  }

  const fresh: SeedJobData = {
    projectKey: project.key, assignee: v.person, progress: { issues: {}, comments: {}, finished: false },
    epics: null, createdAt: d.clock.now(), touchedAt: null,
  };
  const { id, created } = await d.store.createJobOnce('seed', project.key, fresh);
  if (created) {
    await enqueue(d, id, project.key);
    return { jobId: id };
  }
  const job = await d.store.getJob(id);
  if (!job) throw new AppError('NOT_FOUND', 'Sample load not found.');
  // It failed, got stuck or never started: the click only queues it again; the consumer resumes from what is stored
  if ((await seedView(d, job)).status === 'failed') await enqueue(d, id, project.key);
  return { jobId: id };
}

/** A sample epic, marked as sample data from before its first evaluation */
function sampleComponent(epic: string, projectKey: string, name: string): Component {
  return {
    epic, projectKey, name, isSample: true, type49d: 'All Others', software49e: null,
    verdict: null, latest: null, inputHash: null, truncated: false,
    claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    state: 'idle', lastError: null,
  };
}

/** For the queue consumer: creates what is missing, marks the epics as sample data, adds their rates and requests their evaluation. Never throws */
export async function runSeedJob(d: AppDeps, jobId: number): Promise<void> {
  try {
    const job = await d.store.getJob(jobId);
    if (!job || job.kind !== 'seed') return;
    // Ready, or evaluating without being stuck (a repeated message): nothing to do
    const view = await seedView(d, job);
    if (view.status === 'done' || ((job.data as SeedJobData).epics && view.status === 'running')) return;

    let data: SeedJobData = { ...(job.data as SeedJobData), touchedAt: d.clock.now() };
    const total = totalTickets();
    await d.store.updateJob(jobId, { status: 'running', error: null, data });
    try {
      const save = async (p: SampleProgress): Promise<void> => {
        data = { ...data, progress: p, touchedAt: d.clock.now() };
        await d.store.updateJob(jobId, { data, progress: `Creating tickets (${Object.keys(p.issues).length} of ${total})` });
      };
      const progress = await d.jira.createSample(data.projectKey, data.assignee, data.progress, save);
      const epics = EPIC_REFS.map((ref) => progress.issues[ref]?.key);
      if (!progress.finished || epics.some((k) => k === undefined)) throw new Error('Sample load did not finish');
      for (const [k, epic] of (epics as string[]).entries()) {
        const c = await d.store.getComponent(epic);
        if (c?.isSample && c.projectKey === data.projectKey) continue;
        const name = PARCELWISE.epics.find((e) => e.ref === EPIC_REFS[k])!.summary;
        await d.store.upsertComponent(c ? { ...c, isSample: true, projectKey: data.projectKey } : sampleComponent(epic, data.projectKey, name));
      }
      await d.store.upsertRates(PARCELWISE.rates.filter((r) => r.person.startsWith('sample:')));
      for (const epic of epics as string[]) await d.core.requestEvaluation(d, epic, 'seed', 0);
      data = { ...data, progress, epics: epics as string[], touchedAt: d.clock.now() };
      await d.store.updateJob(jobId, { status: 'running', data, progress: `Evaluating (0 of ${EPIC_REFS.length})`, error: null });
    } catch {
      await d.store.updateJob(jobId, { status: 'failed', error: LOAD_FAILED });
    }
  } catch {
    // A queue consumer never throws: Forge would retry for 24 hours
  }
}

/** A job's progress for the UI: only status, progress and error, never its data */
export async function getJob(d: AppDeps, v: Viewer, a: { jobId: number }): Promise<JobView> {
  const job = typeof a.jobId === 'number' ? await d.store.getJob(a.jobId) : null;
  if (!job) throw new AppError('NOT_FOUND', 'Job not found.');
  if (job.kind === 'hours') {
    requireAmounts(v, await d.store.getSettings());
    return hoursJobView(d, job, seesWholeHoursJob(v, job));
  }
  requireAdmin(v);
  if (job.kind === 'seed') return seedView(d, job);
  return { status: job.status, progress: job.progress, error: job.error };
}
