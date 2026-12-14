// Section G: what a freeze would include, freezing, exporting and re-reading the hours.
import { createHash } from 'node:crypto';
import type {
  Component, EpicSnapshot, FrozenTable, Head, HoursRow, Job, Mode, Money, Rate, SectionGTable, SectionGView, Settings, Viewer,
} from '../core/types';
import { PARCELWISE } from '../core/sample/parcelwise';
import { sectionGToCsv } from '../core/sectiong/csv';
import { buildSectionG } from '../core/sectiong/table';
import { AppError, MSG, canSeeProject, inScope, requireAmounts, requireFreeze, visibleOnly } from './access';
import type { AppDeps } from './wiring';
import { listAppComponents } from './components';
import { componentFor, sectionGIssues, visibleIssues } from './visibility';

// ---- rules for what is included

/** Goes into the Section G table: with proof or waiting for an answer, and not withdrawn */
export const claimable = (c: Component): boolean =>
  c.claim !== 'withdrawn' && (c.verdict === 'proof_on_file' || c.verdict === 'needs_answer');

/**
 * Current proof: proof_on_file verified against what the tickets say today. When what the AI reads changes, the
 * evaluation clears inputHash before calling the model; if it does not get to verify the new input (failure, limit), the
 * earlier proof is still shown but is not current
 */
export const currentProof = (c: Component): boolean => c.verdict === 'proof_on_file' && c.inputHash !== null;

/** Included in a freeze: confirmed, with current proof, and with the same proof that was confirmed */
export const confirmedAndCurrent = (c: Component): boolean =>
  c.claim === 'confirmed' && currentProof(c) && c.confirmedInputHash === c.inputHash;

/** For the draft: proof that is no longer current goes as not evaluated (outside the rows), never as proof */
export const asDrafted = (c: Component): Component =>
  (c.verdict === 'proof_on_file' && !currentProof(c) ? { ...c, verdict: null } : c);

/** PARCELWISE.company describes the company for the model ("Parcelwise Inc. (Atlanta, Georgia) sells…"): the name is what comes before the parenthesis */
export function sampleCompanyName(company: string): string {
  return company.split(' (')[0]!.trim() || company;
}

/** The table's entity. Sample data carries its fictional company and never the real EIN */
export function entityFor(mode: Mode, s: Settings): FrozenTable['entity'] {
  return mode === 'sample'
    ? { name: sampleCompanyName(PARCELWISE.company), ein: '', businessCode: '' }
    : { name: s.entityName, ein: s.ein, businessCode: s.businessCode };
}

const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : x);

/** Fingerprint of what is frozen: the table, the entity and the last fingerprint of each chain, with sorted keys.
 *  It is freezeSha in the view and FrozenTable.sha256 when saved: the stored fingerprint also proves the entity and the chains */
export function freezeHash(table: SectionGTable, entity: FrozenTable['entity'], heads: Record<string, Head>): string {
  return createHash('sha256').update(canon({ entity, heads, table }), 'utf8').digest('hex');
}

/** Jira project of a ticket or epic key (PW-1500 → PW). Project keys have no hyphen */
const projectOfKey = (key: string): string => (key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : key);

/** The Jira projects that appear in a frozen table: rows, what is not claimed and the stored chains */
export function frozenProjectKeys(f: FrozenTable): string[] {
  const epics = [...f.table.rows.map((r) => r.epic), ...f.table.notClaimed.map((n) => n.epic), ...Object.keys(f.heads)];
  return [...new Set(epics.map(projectOfKey))].sort();
}

/** Seeing a frozen table (its date, who froze it and its fingerprint) requires seeing all its projects */
export const canSeeFrozen = (v: Viewer, f: FrozenTable): boolean => frozenProjectKeys(f).every((p) => canSeeProject(v, p));

const NO_MONEY = { researchCents: null, supervisionCents: null, supportCents: null, totalCents: null };

/**
 * The table for someone who cannot see amounts: built without rates (so it is not cut at 80 % of wages nor sorted by money,
 * but by hours), and amounts, percentages and people without a rate are left empty
 */
export function tableWithoutAmounts(i: Omit<Parameters<typeof buildSectionG>[0], 'rates'>): SectionGTable {
  const t = buildSectionG({ ...i, rates: [] });
  return {
    ...t,
    rows: t.rows.map((r) => ({ ...r, ...NO_MONEY, cumulativePct: null })),
    aggregate: t.aggregate && { ...t.aggregate, ...NO_MONEY },
    total: { ...t.total, ...NO_MONEY },
    reportedPct: null, backedCents: null, waitingCents: null, missingRates: [],
  };
}

/** The Section G context for a year and mode: shared by the view, freeze and export */
export interface SectionGContext {
  mode: Mode; fiscalYear: number; settings: Settings;
  /** everything in the mode (in real mode, only enabled projects), whether or not the viewer can see it */
  all: Component[];
  /** what the viewer can see */
  visible: Component[];
  hours: HoursRow[]; rates: Rate[]; records: Record<string, number>;
  /** Jira projects of everything in the table: all of them must be visible to freeze */
  projectKeys: string[];
  candidate: { table: SectionGTable; entity: FrozenTable['entity']; heads: Record<string, Head>; sha: string };
}

export async function sectionGContext(d: AppDeps, v: Viewer, mode: Mode, fiscalYear: number): Promise<SectionGContext> {
  const settings = await d.store.getSettings();
  const all = (await listAppComponents(d.store, mode)).filter((c) => inScope(c, settings, mode));
  const [hours, rates, records, allHeads] = await Promise.all([
    d.store.listHours(fiscalYear, mode), d.store.listRates(), d.store.ledgerCounts(), d.store.heads(),
  ]);
  const chosen = all.filter(confirmedAndCurrent);
  const table = buildSectionG({ fiscalYear, mode, components: chosen, hours, rates, records });
  const entity = entityFor(mode, settings);
  const heads: Record<string, Head> = {};
  for (const c of chosen) { const h = allHeads[c.epic]; if (h) heads[c.epic] = h; }
  return {
    mode, fiscalYear, settings, all, visible: visibleOnly(v, all), hours, rates, records,
    projectKeys: [...new Set(all.filter(claimable).map((c) => c.projectKey))].sort(),
    candidate: { table, entity, heads, sha: freezeHash(table, entity, heads) },
  };
}

/** Hours and money of a single project, with the same rules as the table. With no hours that count: 0 hours and a null amount */
export function moneyOf(ctx: SectionGContext, c: Component): Money {
  const t = buildSectionG({ fiscalYear: ctx.fiscalYear, mode: ctx.mode, components: [c], hours: ctx.hours, rates: ctx.rates, records: ctx.records });
  return t.rows[0] ?? t.aggregate ?? { hours: 0, ...NO_MONEY };
}

type Pending = SectionGView['pending'][number];
const WHY: Record<Pending['kind'], string> = {
  needs_answer: 'Waiting for an answer', unconfirmed: 'Not confirmed', outdated_confirmation: 'Changed since confirmation',
};

/** What a freeze would leave out, with its hours and amount: unconfirmed, confirmed on earlier proof, or waiting for an answer */
export function pendingOf(ctx: SectionGContext, comps: Component[], amounts: boolean): SectionGView['pending'] {
  return comps.filter((c) => claimable(c) && !confirmedAndCurrent(c)).map((c) => {
    const money = moneyOf(ctx, c);
    const kind: Pending['kind'] = c.verdict === 'needs_answer' ? 'needs_answer'
      : c.claim === 'confirmed' ? 'outdated_confirmation' : 'unconfirmed';
    return { epic: c.epic, name: c.name, kind, why: WHY[kind], hours: money.hours, totalCents: amounts ? money.totalCents : null };
  });
}

function checkPeriod(a: { mode: unknown; fiscalYear: unknown }): { mode: Mode; fiscalYear: number } {
  if (a.mode !== 'sample' && a.mode !== 'real') throw new AppError('BAD_INPUT', 'Pick sample or real data.');
  if (typeof a.fiscalYear !== 'number' || !Number.isInteger(a.fiscalYear) || a.fiscalYear < 1990 || a.fiscalYear > 2100) {
    throw new AppError('BAD_INPUT', 'Pick a fiscal year.');
  }
  return { mode: a.mode, fiscalYear: a.fiscalYear };
}

// ---- freeze and export

export async function freezeYear(
  d: AppDeps, v: Viewer, a: { mode: Mode; fiscalYear: number; freezeSha: string },
): Promise<{ id: number; sha256: string; pending: SectionGView['pending'] }> {
  const { mode, fiscalYear } = checkPeriod(a);
  const ctx = await sectionGContext(d, v, mode, fiscalYear);
  requireFreeze(v, ctx.settings, ctx.projectKeys);
  const hours = await hoursJobView(d, await hoursJob(d, mode, fiscalYear), false);
  if (hours.status === 'queued' || hours.status === 'running') throw new AppError('HOURS_RUNNING', MSG.hoursRunning);
  const { table, entity, heads, sha } = ctx.candidate;
  if (a.freezeSha !== sha) throw new AppError('TABLE_CHANGED', MSG.tableChanged);
  // Freezing again always creates a new table; the earlier one stays
  const id = await d.store.saveFrozen({ fiscalYear, mode, at: d.clock.now(), by: v.person, entity, table, heads, sha256: sha });
  return { id, sha256: sha, pending: pendingOf(ctx, ctx.all, true) };
}

/** The latest frozen table for that year and mode (requires seeing all its projects); if there is none, today's table as DRAFT */
export async function exportCsv(d: AppDeps, v: Viewer, a: { mode: Mode; fiscalYear: number }): Promise<{ filename: string; csv: string }> {
  const { mode, fiscalYear } = checkPeriod(a);
  const base = `section-g-FY${fiscalYear}${mode === 'sample' ? '-sample' : ''}`;
  const frozen = await d.store.latestFrozen(fiscalYear, mode);
  if (frozen) {
    requireFreeze(v, await d.store.getSettings(), frozenProjectKeys(frozen));
    return { filename: `${base}.csv`, csv: sectionGToCsv(frozen) };
  }
  const ctx = await sectionGContext(d, v, mode, fiscalYear);
  requireFreeze(v, ctx.settings, ctx.projectKeys);
  // The draft's sentences (unconfirmed 49(f), reason for a routine), only from tickets the exporter can see today: the tab's
  // rule (componentFor). The frozen table above is what was filed and goes out as is
  const seen = await visibleIssues(d, v, ctx.all.flatMap(sectionGIssues));
  const components = ctx.all.map((c) => componentFor(asDrafted(c), seen));
  const draft = buildSectionG({ fiscalYear, mode, components, hours: ctx.hours, rates: ctx.rates, records: ctx.records });
  return { filename: `${base}-DRAFT.csv`, csv: sectionGToCsv({ draft, entity: ctx.candidate.entity }) };
}

// ---- jobs: what the UI sees and when one got stuck

/** The only thing the UI receives about a job */
export interface JobView { status: Job['status']; progress: string; error: string | null }
/** With no progress for longer than this, a job counts as stuck and the next click queues it again */
export const STALL_MS = 2 * 60_000;
/** A job that nobody started within this time counts as queued with no message */
export const NOSTART_MS = 30_000;
export const ms = (iso: string): number => Date.parse(iso);
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---- re-read the hours: one job per mode and year, run in rounds

/** Each round uses its own item numbers (round × 10,000 + position), so a new click does not clash with items already taken */
const ITEMS_PER_RUN = 10_000;
interface HoursJobData { mode: Mode; fiscalYear: number; run: number; epics: string[]; startedAt: string | null }
interface HoursItem { epic: string; ok: boolean; read: boolean; at: string }

/** The hours job for that mode and year. If it does not exist, creates it at rest (round 0) */
async function hoursJob(d: AppDeps, mode: Mode, fiscalYear: number): Promise<Job> {
  const idle: HoursJobData = { mode, fiscalYear, run: 0, epics: [], startedAt: null };
  const { id } = await d.store.createJobOnce('hours', `${mode}:${fiscalYear}`, idle);
  const job = await d.store.getJob(id);
  if (!job) throw new AppError('NOT_FOUND', 'Job not found.');
  return job;
}

async function runItems(d: AppDeps, jobId: number, run: number): Promise<HoursItem[]> {
  return (await d.store.listJobItems(jobId))
    .filter((i) => Math.floor(i.item / ITEMS_PER_RUN) === run)
    .map((i) => i.result as HoursItem);
}

/** No counts for someone who cannot see every project in the job: the numbers would reveal how many hidden projects there are */
const NO_COUNT = 'Reading hours…';
const projectsText = (n: number, counts: boolean): string => (counts ? plural(n, 'project', 'projects') : 'some projects');

function outcome(items: HoursItem[], n: number, counts: boolean): JobView {
  const failed = items.filter((i) => !i.ok).length;
  const unread = items.filter((i) => i.ok && !i.read).length;
  if (failed > 0) {
    return { status: 'failed', progress: counts ? `Reading hours (${n} of ${n})` : NO_COUNT, error: `Could not read hours for ${projectsText(failed, counts)}. Try again.` };
  }
  if (unread > 0) return { status: 'done', progress: `Could not read hours for ${projectsText(unread, counts)} (time tracking is off).`, error: null };
  return { status: 'done', progress: 'Hours up to date', error: null };
}

/** The viewer can see every project in the current round: only then does the progress show counts */
export function seesWholeHoursJob(v: Viewer, job: Job): boolean {
  return (job.data as HoursJobData).epics.every((e) => canSeeProject(v, projectOfKey(e)));
}

/** The state of an hours job, taken from its items: a finished one never goes back to "running". counts: show how many are done */
export async function hoursJobView(d: AppDeps, job: Job, counts: boolean): Promise<JobView> {
  const data = job.data as HoursJobData;
  if (data.run === 0 || data.startedAt === null) return { status: 'done', progress: '', error: null };
  const n = data.epics.length;
  const items = await runItems(d, job.id, data.run);
  if (items.length >= n) return outcome(items, n, counts);
  const progress = counts ? `Reading hours (${items.length} of ${n})` : NO_COUNT;
  if (job.status === 'failed' && job.error) return { status: 'failed', progress, error: job.error };
  const now = ms(d.clock.now());
  const last = Math.max(ms(data.startedAt), ...items.map((i) => ms(i.at)));
  if (items.length === 0 && now - ms(data.startedAt) > NOSTART_MS) return { status: 'failed', progress, error: 'Could not start reading hours. Try again.' };
  if (now - last > STALL_MS) return { status: 'failed', progress, error: 'Reading hours stopped. Try again.' };
  return { status: items.length === 0 ? 'queued' : 'running', progress, error: null };
}

/** Re-reads the hours of each claimed project, one per item, without the model. While a round is in progress, another click returns the same one */
export async function refreshHours(d: AppDeps, v: Viewer, a: { mode: Mode; fiscalYear: number }): Promise<{ jobId: number }> {
  const { mode, fiscalYear } = checkPeriod(a);
  const settings = await d.store.getSettings();
  requireAmounts(v, settings);
  const job = await hoursJob(d, mode, fiscalYear);
  const now = await hoursJobView(d, job, false);
  if (now.status === 'queued' || now.status === 'running') return { jobId: job.id };

  // New round: the job finished, failed or got stuck, so no consumer of this round is writing it
  const epics = (await listAppComponents(d.store, mode)).filter((c) => inScope(c, settings, mode) && claimable(c)).map((c) => c.epic);
  const run = (job.data as HoursJobData).run + 1;
  const data: HoursJobData = { mode, fiscalYear, run, epics, startedAt: d.clock.now() };
  await d.store.updateJob(job.id, { status: epics.length ? 'queued' : 'done', progress: '', error: null, data });
  for (const [k, epic] of epics.entries()) {
    await d.queue.push({ t: 'job', jobId: job.id, item: run * ITEMS_PER_RUN + k }, { delaySeconds: 0, serialKey: epic });
  }
  return { jobId: job.id };
}

/** An epic's hours as the ledger stores them: the epic's own and its tickets' */
export function hoursFromSnapshot(epic: string, s: EpicSnapshot): HoursRow[] {
  return [s.epic, ...s.issues].flatMap((i) => i.worklogs.map((w) => ({
    epic, issue: i.key, worklogId: w.id, person: w.author, started: w.started, seconds: w.seconds,
  })));
}

/** Saves the item's result; if it cannot, tries to save it as failed. False if that fails too */
async function saveItem(d: AppDeps, jobId: number, item: number, result: HoursItem): Promise<boolean> {
  try { await d.store.saveJobItem(jobId, item, result); return true; } catch { /* try as failed */ }
  try { await d.store.saveJobItem(jobId, item, { ...result, ok: false }); return true; } catch { return false; }
}

/** For the queue consumer: re-reads an epic's hours, without the model. Never throws */
export async function runHoursJob(d: AppDeps, jobId: number, item: number): Promise<void> {
  try {
    const job = await d.store.getJob(jobId);
    if (!job || job.kind !== 'hours') return;
    const data = job.data as HoursJobData;
    const run = Math.floor(item / ITEMS_PER_RUN);
    const epic = data.epics[item % ITEMS_PER_RUN];
    // A message from an earlier round does nothing; neither does an item already taken by another delivery
    if (run !== data.run || epic === undefined || !(await d.store.claimJobItem(jobId, item))) return;

    const result: HoursItem = { epic, ok: true, read: true, at: d.clock.now() };
    try {
      const s = await d.jira.getEpicSnapshot(epic);
      result.read = s.hoursRead;
      if (s.hoursRead) await d.store.replaceHours(epic, hoursFromSnapshot(epic, s));
    } catch {
      result.ok = false;
    }
    // Progress and the end are read from the items (hoursJobView); the job is only written if the item could not be saved
    if (!(await saveItem(d, jobId, item, result))) {
      await d.store.updateJob(jobId, { status: 'failed', error: 'Could not save the hours progress. Try again.' });
    }
  } catch {
    // A queue consumer never throws: Forge would retry for 24 hours
  }
}
