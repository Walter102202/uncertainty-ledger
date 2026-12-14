// UI views: ticket block, Ledger, Section G, breakdown and admin page.
import type {
  AdminView, Breakdown, Component, Evaluation, HoursRow, IssueBrief, LedgerRow, LedgerRowView, LedgerView, LinkedItem, Mode, Money, PanelView, Person, Quote,
  Rate, SampleDataset, SectionGView, Settings, TestKey, Viewer,
} from '../core/types';
import { verifyChain } from '../core/ledger/chain';
import { PARCELWISE } from '../core/sample/parcelwise';
import { buildSectionG } from '../core/sectiong/table';
import { AppError, canSeeAmounts, canSeeProject, forbidden, freezeCheck, inScope, requireAdmin, visibleOnly } from './access';
import { infoSoughtDraft } from './confirm';
import { canSeeFrozen, entityFor, pendingOf, sectionGContext, tableWithoutAmounts } from './freeze';
import { commentIdOf, componentFor, epicOf, evaluationFor, readIssues, sectionGIssues, visibleIssues, withVisibleComments } from './visibility';
import type { AppDeps } from './wiring';
import { isSelfTestEpic, listAppComponents } from './components';

/** The contract fixes the sample data year to the literal 2026 */
export const SAMPLE_FISCAL_YEAR: SampleDataset['fiscalYear'] = 2026;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'May 15', in UTC. The mockup's format for a quote's source and the confirmation date */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export function shortHash(h: string): string {
  return `${h.slice(0, 8)}…${h.slice(-4)}`;
}

export function toRowView(r: LedgerRow, superseded: ReadonlySet<number>): LedgerRowView {
  return {
    id: r.id, kind: r.kind, issue: r.issue, text: r.text, author: r.author.name,
    date: r.jiraDate ?? r.capturedAt, shortHash: shortHash(r.rowHash), shortPrev: shortHash(r.prevHash),
    superseded: superseded.has(r.id),
  };
}

const TESTS: { key: TestKey; label: string }[] = [
  { key: 'permitted_purpose', label: 'Permitted purpose' },
  { key: 'technological', label: 'Technological in nature' },
  { key: 'uncertainty', label: 'Technical uncertainty' },
  { key: 'experimentation', label: 'Process of experimentation' },
];

/** The four IRS tests in order. backedBy only for experimentation: pull requests closed without merge on its quote's ticket */
export function panelTests(e: Evaluation, links: LinkedItem[]): PanelView['tests'] {
  return TESTS.map(({ key, label }) => {
    const { status, quote } = e.tests[key];
    let backedBy: string | null = null;
    if (key === 'experimentation' && quote) {
      const n = links.filter((l) => l.issue === quote.issue && l.kind === 'pull_request' && l.state === 'DECLINED').length;
      if (n > 0) backedBy = `Related: ${n} pull ${n === 1 ? 'request' : 'requests'} closed without merge`;
    }
    return {
      key, label, status,
      quote: quote?.text ?? null,
      source: quote ? (quote.source.date ? `${quote.issue}, ${shortDate(quote.source.date)}` : quote.issue) : null,
      backedBy,
    };
  });
}

/** With no mode requested: sample when there is sample data and nothing real; otherwise real */
export function resolveMode(requested: Mode | undefined, hasSample: boolean, hasReal: boolean): Mode {
  if (requested) return requested;
  return hasSample && !hasReal ? 'sample' : 'real';
}

/** Sample data is from 2026. For real data: the fiscal year in settings or the current year (UTC) */
export function defaultYear(mode: Mode, s: Settings, now: string): number {
  if (mode === 'sample') return SAMPLE_FISCAL_YEAR;
  return s.fiscalYear ?? new Date(now).getUTCFullYear();
}

/** The first sentence of a quote: what the row of a routine project shows */
export function firstSentence(text: string | undefined): string | null {
  if (!text) return null;
  const m = /^.*?[.!?](?=\s|$)/s.exec(text.trim());
  return m ? m[0] : text.trim();
}

// ---- use cases: one resolver per function. The server always builds the viewer

const MESSAGES: Partial<Record<PanelView['state'], string>> = {
  no_epic: 'This ticket is not part of an epic. Add it to an epic to track proof.',
  inactive_project: 'Uncertainty Ledger is not active in this project. A Jira admin can activate it in the app settings.',
  error: 'Could not evaluate. Try again.',
  budget_day: 'Daily evaluation limit reached. It resets tomorrow.',
  budget_total: 'This site reached its evaluation limit.',
  paused: 'Evaluation is paused.',
};
const hoursHint = (year: number): string => `This ticket is done with no hours logged in FY${year}. Log them in Jira so they count.`;
const EMPTY_EPIC = 'This epic has no tickets yet.';
const PANEL_LEDGER_ROWS = 5;
const PAGE_LEDGER_ROWS = 10;
/** How many recent rows are searched for the 10 the viewer can see: limits the requests to Jira */
const LEDGER_ROWS_CHECKED = 30;

/** A result's sentences shown by the Ledger and Section G: a routine's evidence and the unconfirmed 49(f) draft */
function pageQuotes(c: Component): Quote[] {
  if (!c.latest) return [];
  return [...(c.verdict === 'routine' ? c.latest.evidence : []), ...(c.claim !== 'confirmed' ? c.latest.infoSought : [])];
}

function emptyPanel(state: PanelView['state'], isSample: boolean): PanelView {
  return {
    state, message: MESSAGES[state] ?? null, epic: null, verdict: null, reason: null, tests: [], questions: [],
    canAnswer: false, sampleAnswer: null, isSample, truncated: false, ledger: [], links: 'not_loaded', hoursHint: null,
  };
}

function panelState(c: Component | null, paused: boolean): PanelView['state'] {
  if (paused) return 'paused';
  if (!c) return 'not_evaluated';
  if (c.state === 'idle') return c.verdict ? 'ready' : 'not_evaluated';
  return c.state;
}

/** The newest rows first (only those that pass keep), marking the ones a later row replaces */
function latestRows(rows: LedgerRow[], limit: number, keep: (r: LedgerRow) => boolean = () => true): LedgerRowView[] {
  const superseded = new Set(rows.flatMap((r) => (r.supersedes === null ? [] : [r.supersedes])));
  return newestFirst(rows).filter(keep).slice(0, limit).map((r) => toRowView(r, superseded));
}

const newestFirst = (rows: LedgerRow[]): LedgerRow[] => [...rows].sort((a, b) => b.id - a.id);

/**
 * Ticket block. Visible to anyone who can see that ticket in Jira; its epic's data only if they can also see the epic.
 * lozengeOnly: for the status lozenge (entry/status.ts), which only uses state and verdict: no tests or reason, so it does not
 * ask Jira about the quoted tickets
 */
export async function getPanelView(d: AppDeps, v: Viewer, a: { issueKey: string; lozengeOnly?: boolean }): Promise<PanelView> {
  const brief = typeof a.issueKey === 'string' ? await d.jira.getIssueBrief(a.issueKey, 'user') : null;
  if (!brief) throw forbidden();
  if (!brief.epicKey) return emptyPanel('no_epic', brief.isSample);
  const [epic, settings] = await Promise.all([epicOf(d, brief), d.store.getSettings()]);
  if (!epic) return emptyPanel('no_epic', brief.isSample);
  if (!brief.isSample && !settings.activeProjects.includes(brief.projectKey)) return emptyPanel('inactive_project', false);

  const epicKey = brief.epicKey;
  const mode: Mode = brief.isSample ? 'sample' : 'real';
  const year = defaultYear(mode, settings, d.clock.now());
  const [c, links, questions, rows, hours] = await Promise.all([
    d.store.getComponent(epicKey),
    d.store.getLinks(epicKey),
    d.store.questions({ epic: epicKey, issue: brief.key, status: 'open' }),
    d.store.findLedger({ issue: brief.key }),
    brief.done ? d.store.listHours(year, mode) : Promise.resolve([]),
  ]);
  const state = panelState(c, d.core.evaluationPaused);
  // In the block of the epic itself with no result, check whether it has tickets: an empty epic will not be evaluated
  const empty = state === 'not_evaluated' && brief.key === epicKey
    && (await d.jira.getEpicSnapshot(epicKey).then((s) => s.issues.length === 0, () => false));
  // The quoted sentences and the reason, only from tickets the viewer can see today (one Jira request); the open ticket and the
  // epic are already checked
  const shown = c?.latest && a.lozengeOnly !== true
    ? evaluationFor(c.latest, await visibleIssues(d, v, readIssues(c.latest), [brief.key, epicKey])) : null;
  const open = [...questions].sort((x, y) => x.askedAt.localeCompare(y.askedAt) || x.id - y.id);
  return {
    state, message: empty ? EMPTY_EPIC : MESSAGES[state] ?? null,
    epic: { key: epicKey, name: c?.name ?? epicKey },
    verdict: c?.verdict ?? null, reason: shown?.complete ? shown.ev.reason : null,
    tests: shown ? panelTests(shown.ev, links) : [],
    questions: open.map((q) => ({ id: q.id, text: q.text, askedAt: q.askedAt })),
    canAnswer: brief.canComment && open.length > 0,
    sampleAnswer: brief.isSample && open.length > 0 ? PARCELWISE.sampleAnswer : null,
    isSample: brief.isSample, truncated: c?.truncated ?? false,
    // Comment rows, only if the viewer can see the comment today (the status lozenge does not ask: it does not use them)
    ledger: latestRows(a.lozengeOnly === true ? rows.filter((r) => commentIdOf(r.sourceId) === null) : await withVisibleComments(d, rows), PANEL_LEDGER_ROWS),
    links: 'not_loaded',
    hoursHint: brief.done && !hours.some((h) => h.issue === brief.key) ? hoursHint(year) : null,
  };
}

function checkMode(mode: unknown): Mode | undefined {
  if (mode === undefined) return undefined;
  if (mode !== 'sample' && mode !== 'real') throw new AppError('BAD_INPUT', 'Pick sample or real data.');
  return mode;
}

function checkYear(y: unknown): number | undefined {
  if (y === undefined) return undefined;
  if (typeof y !== 'number' || !Number.isInteger(y) || y < 1990 || y > 2100) throw new AppError('BAD_INPUT', 'Pick a fiscal year.');
  return y;
}

/** What each mode holds for the viewer, and the mode that applies */
async function pageScope(d: AppDeps, v: Viewer, settings: Settings, requested: Mode | undefined) {
  const [sampleAll, realAll] = await Promise.all([listAppComponents(d.store, 'sample'), listAppComponents(d.store, 'real')]);
  const sample = visibleOnly(v, sampleAll.filter((c) => inScope(c, settings, 'sample')));
  const real = visibleOnly(v, realAll.filter((c) => inScope(c, settings, 'real')));
  const mode = resolveMode(requested, sample.length > 0, real.length > 0);
  return { sampleAll, sample, real, mode, comps: mode === 'sample' ? sample : real };
}

/** Ledger tab. Everyone sees it, only with the Jira projects each person can see */
export async function getLedgerView(d: AppDeps, v: Viewer, a: { mode?: Mode }): Promise<LedgerView> {
  const settings = await d.store.getSettings();
  const { sampleAll, sample, real, mode, comps } = await pageScope(d, v, settings, checkMode(a.mode));
  const [counts, anchors, rowsByEpic, openByEpic] = await Promise.all([
    d.store.ledgerCounts(),
    d.store.frozenHeads(),
    Promise.all(comps.map((c) => d.store.findLedger({ epic: c.epic }))),
    Promise.all(comps.map((c) => d.store.questions({ epic: c.epic, status: 'open' }))),
  ]);

  // What the page shows from each ticket (recent rows, routine quote, 49(f) draft), only if the viewer can see it today.
  // Rows are checked among the newest: older ones never make it to the list
  const allRows = rowsByEpic.flat();
  const seen = await visibleIssues(d, v, [
    ...newestFirst(allRows).slice(0, LEDGER_ROWS_CHECKED).map((r) => r.issue),
    ...comps.flatMap((c) => pageQuotes(c).map((q) => q.issue)),
  ]);

  const components = comps.map((c, k) => {
    const open = [...openByEpic[k]!].sort((x, y) => x.askedAt.localeCompare(y.askedAt) || x.id - y.id);
    const confirmedLabel = c.claim === 'confirmed' && c.confirmedAt ? `Confirmed, ${shortDate(c.confirmedAt)}`
      : c.claim === 'withdrawn' ? `Withdrawn: ${c.withdrawnReason ?? ''}` : null;
    const latest = c.latest ? evaluationFor(c.latest, seen).ev : null;
    return {
      epic: c.epic, name: c.name, type49d: c.type49d, software49e: c.software49e, verdict: c.verdict, state: c.state, inputHash: c.inputHash,
      records: counts[c.epic] ?? 0, openQuestions: open.length, waitingFor: open[0]?.askedOf?.name ?? null,
      claim: c.claim, confirmedLabel,
      canConfirm: canSeeProject(v, c.projectKey) && c.verdict === 'proof_on_file',
      needsReconfirm: c.claim === 'confirmed' && c.confirmedInputHash !== c.inputHash,
      routineQuote: c.verdict === 'routine' ? firstSentence(latest?.evidence[0]?.text) : null,
      infoSought: c.claim === 'confirmed' ? c.infoSoughtApproved ?? '' : infoSoughtDraft({ ...c, latest }),
    };
  });

  let ok = true;
  let brokenEpic: string | null = null;
  let rows = 0;
  comps.forEach((c, k) => {
    const chain = rowsByEpic[k]!;
    rows += chain.length;
    if (ok && !verifyChain(chain, anchors[c.epic] ?? []).ok) { ok = false; brokenEpic = c.epic; }
  });

  return {
    setup: sampleAll.length === 0 && settings.activeProjects.length === 0 ? 'empty' : 'ready',
    mode, hasSample: sample.length > 0, hasReal: real.length > 0, isAdmin: v.isAdmin,
    fiscalYear: defaultYear(mode, settings, d.clock.now()),
    entityName: entityFor(mode, settings).name,
    components,
    latest: await readableLatest(d, allRows, seen),
    chain: { ok, rows, brokenEpic },
  };
}

/** The 10 newest rows from tickets the viewer can see; of those, comment rows only if they can see the comment (may leave fewer than 10) */
async function readableLatest(d: AppDeps, rows: LedgerRow[], seen: ReadonlySet<string>): Promise<LedgerRowView[]> {
  const shown = newestFirst(rows).filter((r) => seen.has(r.issue)).slice(0, PAGE_LEDGER_ROWS);
  const readable = new Set((await withVisibleComments(d, shown)).map((r) => r.id));
  return latestRows(rows, PAGE_LEDGER_ROWS, (r) => readable.has(r.id));
}

/** Section G tab. Without permission to see amounts, all amounts are null */
export async function getSectionGView(d: AppDeps, v: Viewer, a: { mode?: Mode; fiscalYear?: number }): Promise<SectionGView> {
  const settings = await d.store.getSettings();
  const { mode } = await pageScope(d, v, settings, checkMode(a.mode));
  const fiscalYear = checkYear(a.fiscalYear) ?? defaultYear(mode, settings, d.clock.now());
  const ctx = await sectionGContext(d, v, mode, fiscalYear);
  const amounts = canSeeAmounts(v, ctx.settings);
  // The table shows the 49(f) draft of what is unconfirmed and a routine's reason: only from tickets the viewer can see today
  const seen = await visibleIssues(d, v, ctx.visible.flatMap(sectionGIssues));
  const input = { fiscalYear, mode, components: ctx.visible.map((c) => componentFor(c, seen)), hours: ctx.hours, records: ctx.records };
  const table = amounts ? buildSectionG({ ...input, rates: ctx.rates }) : tableWithoutAmounts(input);
  const check = freezeCheck(v, ctx.settings, ctx.projectKeys);
  const frozen = await d.store.latestFrozen(fiscalYear, mode);
  return {
    canSeeAmounts: amounts, table,
    // The fingerprint also summarizes what the viewer cannot see: it only goes to someone who can freeze
    canFreeze: check.ok, freezeNote: check.note, freezeSha: check.ok ? ctx.candidate.sha : null,
    // Date, author and fingerprint of what is frozen, only for someone who can see all its projects
    frozen: frozen && canSeeFrozen(v, frozen) ? { id: frozen.id, at: frozen.at, by: frozen.by.name, sha256: frozen.sha256 } : null,
    pending: pendingOf(ctx, ctx.visible, amounts),
  };
}

/** An epic's tickets with their role, hours and amounts per column. It is what a click on a figure opens */
export async function getBreakdown(d: AppDeps, v: Viewer, a: { epic: string; fiscalYear: number }): Promise<Breakdown> {
  const c = typeof a.epic === 'string' ? await d.store.getComponent(a.epic) : null;
  if (!c || !canSeeProject(v, c.projectKey)) throw forbidden();
  const fiscalYear = checkYear(a.fiscalYear);
  if (fiscalYear === undefined) throw new AppError('BAD_INPUT', 'Pick a fiscal year.');
  const mode: Mode = c.isSample ? 'sample' : 'real';
  const [settings, allHours, rates] = await Promise.all([d.store.getSettings(), d.store.listHours(fiscalYear, mode), d.store.listRates()]);
  const amounts = canSeeAmounts(v, settings);
  const hours = allHours.filter((h) => h.epic === c.epic);

  const issues = (c.latest?.issues ?? []).map(({ key, role }) => {
    const rawHours = hours.filter((h) => h.issue === key).reduce((s, h) => s + h.seconds, 0) / 3600;
    let money: Money = { hours: rawHours, ...MONEY_NULL };
    if (role !== 'excluded' && c.latest) {
      // The same rules as the table, applied to a single ticket
      const one: Component = { ...c, verdict: 'proof_on_file', claim: 'unconfirmed', latest: { ...c.latest, issues: [{ key, role, exclusionReason: null }] } };
      const t = buildSectionG({ fiscalYear, mode, components: [one], hours, rates, records: {} });
      const m = t.rows[0] ?? t.aggregate;
      if (m) money = m;
    }
    return { key, role, hours: money.hours, ...(amounts ? pickCents(money) : MONEY_NULL) };
  });
  return { epic: c.epic, issues };
}

const MONEY_NULL = { researchCents: null, supervisionCents: null, supportCents: null, totalCents: null };
const pickCents = (m: Money) => ({ researchCents: m.researchCents, supervisionCents: m.supervisionCents, supportCents: m.supportCents, totalCents: m.totalCents });

// ---- admin

/** What the store check writes (src/selftest/storeChecks.ts): SELFTEST-<n> epics and the person selftest:ana */
const isSelfTest = (h: HoursRow): boolean => isSelfTestEpic(h.epic) || h.person.key.startsWith('selftest:');

/**
 * The people who logged real hours in the settings' fiscal year (or the current year), counting only the
 * hours of epics in projects the viewer can see: being an admin does not widen what a person sees.
 * Hours of an epic with no stored project do not count, nor do those the store check leaves behind
 */
async function peopleWithHours(d: AppDeps, v: Viewer, s: Settings): Promise<Map<string, { person: Person; seconds: number }>> {
  const [hours, comps] = await Promise.all([d.store.listHours(defaultYear('real', s, d.clock.now()), 'real'), listAppComponents(d.store, 'real')]);
  const seen = new Set(visibleOnly(v, comps).map((c) => c.epic));
  const people = new Map<string, { person: Person; seconds: number }>();
  for (const h of hours) {
    if (!seen.has(h.epic) || isSelfTest(h)) continue;
    const p = people.get(h.person.key) ?? { person: h.person, seconds: 0 };
    p.seconds += h.seconds;
    people.set(h.person.key, p);
  }
  return people;
}

export async function getAdminView(d: AppDeps, v: Viewer, _a: object = {}): Promise<AdminView> {
  requireAdmin(v);
  const settings = await d.store.getSettings();
  const [projects, people, rates, usage] = await Promise.all([
    d.jira.listProjects(), peopleWithHours(d, v, settings), d.store.listRates(), d.store.usageSummary(d.clock.now().slice(0, 10)),
  ]);
  const rateOf = new Map(rates.map((r) => [r.person, r]));
  return {
    settings,
    projects: projects.map(({ key, name }) => ({ key, name })),
    people: [...people.values()]
      .sort((x, y) => x.person.name.localeCompare(y.person.name))
      .map(({ person, seconds }) => ({ person, hours: seconds / 3600, rate: rateOf.get(person.key) ?? null })),
    usage: { today: usage.evalToday, total: usage.evalTotal },
  };
}

export async function listProjects(d: AppDeps, v: Viewer, _a: object = {}): Promise<{ key: string; name: string; hasEpicType: boolean }[]> {
  requireAdmin(v);
  return d.jira.listProjects();
}

const MAX_TEXT = 200;
const MAX_LIST = 500;

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length > MAX_TEXT) throw new AppError('BAD_INPUT', `${field} must be text of up to ${MAX_TEXT} characters.`);
  return value.trim();
}

function keys(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_LIST || !value.every((x) => typeof x === 'string' && x.length > 0 && x.length <= MAX_TEXT)) {
    throw new AppError('BAD_INPUT', `${field} must be a list of keys.`);
  }
  return [...new Set(value as string[])];
}

export async function saveSettings(d: AppDeps, v: Viewer, patch: Partial<Settings>): Promise<{ ok: true }> {
  requireAdmin(v);
  if (!patch || typeof patch !== 'object') throw new AppError('BAD_INPUT', 'Nothing to save.');
  const clean: Partial<Settings> = {};
  if (patch.fiscalYear !== undefined) {
    if (patch.fiscalYear !== null && checkYear(patch.fiscalYear) === undefined) throw new AppError('BAD_INPUT', 'Pick a fiscal year.');
    clean.fiscalYear = patch.fiscalYear;
  }
  if (patch.entityName !== undefined) clean.entityName = text(patch.entityName, 'Entity name');
  if (patch.ein !== undefined) clean.ein = text(patch.ein, 'EIN');
  if (patch.businessCode !== undefined) clean.businessCode = text(patch.businessCode, 'Business code');
  if (patch.activeProjects !== undefined) clean.activeProjects = keys(patch.activeProjects, 'Active projects');
  if (patch.financeAccountIds !== undefined) clean.financeAccountIds = keys(patch.financeAccountIds, 'Finance team');
  await d.store.saveSettings(clean);
  return { ok: true };
}

const RATE_CLASSES: readonly Rate['rateClass'][] = ['research', 'supervision', 'support'];
const MAX_RATE_CENTS = 1_000_000;   // US$10,000 an hour

/** Real rates: one per person who logged hours. Sample rates are not changed from here */
export async function saveRates(d: AppDeps, v: Viewer, rates: Rate[]): Promise<{ ok: true }> {
  requireAdmin(v);
  if (!Array.isArray(rates) || rates.length > MAX_LIST) throw new AppError('BAD_INPUT', 'Send a list of rates.');
  const people = await peopleWithHours(d, v, await d.store.getSettings());
  const clean: Rate[] = rates.map((r) => {
    if (!r || typeof r.person !== 'string') throw new AppError('BAD_INPUT', 'Each rate needs a person.');
    if (r.person.startsWith('sample:')) throw new AppError('BAD_INPUT', "Sample rates can't be changed.");
    const who = people.get(r.person);
    if (!who) throw new AppError('BAD_INPUT', `${r.person} has no hours logged this fiscal year.`);
    if (!Number.isInteger(r.hourlyCostCents) || r.hourlyCostCents < 0 || r.hourlyCostCents > MAX_RATE_CENTS) {
      throw new AppError('BAD_INPUT', `Check the hourly cost for ${who.person.name}.`);
    }
    if (!RATE_CLASSES.includes(r.rateClass)) throw new AppError('BAD_INPUT', `Pick research, supervision or support for ${who.person.name}.`);
    return { person: r.person, name: who.person.name, hourlyCostCents: r.hourlyCostCents, rateClass: r.rateClass };
  });
  await d.store.upsertRates(clean);
  return { ok: true };
}
