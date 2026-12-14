// Test world for the app layer: the doubles from test/fakes plus the real functions from the rest of the app.
// testCore() builds D2Core with the real requestEvaluation and EVALUATION_PAUSED; evaluationPaused can be changed.
import { makeFakes, newComponent, type Fakes } from '../fakes';
import type { AppDeps, D2Core } from '../../src/app/wiring';
import { AppError } from '../../src/app/access';
import { PARCELWISE } from '../../src/core/sample/parcelwise';
import { requestEvaluation } from '../../src/app/evaluateEpic';
import { EVALUATION_PAUSED } from '../../src/core/ai/models';
import type { Component, Evaluation, HoursRow, IssueBrief, LedgerInput, Person, Quote, Rate, Settings, StoredQuestion, Verdict, Viewer } from '../../src/core/types';

export const ANA: Person = { key: 'acc-ana', name: 'Ana Ruiz' };       // tech lead
export const BEN: Person = { key: 'acc-ben', name: 'Ben Okoro' };      // engineer
export const KIM: Person = { key: 'acc-kim', name: 'Kim Lee' };        // support
export const FIN: Person = { key: 'acc-fin', name: 'Fay Ito' };        // finance
export const ADA: Person = { key: 'acc-ada', name: 'Ada Admin' };      // Jira admin

/** PARCELWISE refs in creation order: each epic, then its tickets (19 in total) */
export const SAMPLE_REFS: string[] = PARCELWISE.epics.flatMap((e) => [e.ref, ...e.issues.map((i) => i.ref)]);

/** D2Core with the real functions. Mutable: `w.core.evaluationPaused = true` */
export function testCore(): D2Core {
  return { requestEvaluation, evaluationPaused: EVALUATION_PAUSED };
}

export function quote(issue: string, text: string, date: string | null = '2026-05-15T16:12:00.000Z'): Quote {
  return { issue, text, source: { kind: 'comment', id: `comment:1@${date}`, author: BEN, date } };
}

export function evaluation(verdict: Verdict, over: Partial<Evaluation> = {}): Evaluation {
  const shown = verdict === 'proof_on_file';
  return {
    verdict, reason: `Reason for ${verdict}`, evidence: [quote('PW-1502', 'Parallel 2-opt moves: 14 min to 9 min')],
    tests: {
      permitted_purpose: { status: 'shown', quote: quote('PW-1500', 'Dispatchers need a plan in under 2 minutes', '2026-04-06T10:00:00.000Z') },
      technological: { status: 'shown', quote: quote('PW-1501', '~80% of the time is in the local search moves', '2026-04-09T10:00:00.000Z') },
      uncertainty: shown ? { status: 'shown', quote: quote('PW-1502', "We don't know yet if any local search can hit 2 min") } : { status: 'missing', quote: null },
      experimentation: shown ? { status: 'shown', quote: quote('PW-1502', 'Parallel 2-opt moves: 14 min to 9 min') } : { status: 'missing', quote: null },
    },
    issues: [{ key: 'PW-1502', role: 'research', exclusionReason: null }],
    questions: [], infoSought: [], dropped: [], ...over,
  };
}

export function hoursRow(epic: string, issue: string, person: Person, hours: number, started = '2026-03-10T10:00:00.000Z'): HoursRow {
  return { epic, issue, worklogId: `w-${epic}-${issue}-${person.key}-${hours}-${started}`, person, started, seconds: hours * 3600 };
}

export const rate = (person: Person, dollars: number, rateClass: Rate['rateClass'] = 'research'): Rate =>
  ({ person: person.key, name: person.name, hourlyCostCents: dollars * 100, rateClass });

export async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try { await p; return null; } catch (e) { return e instanceof AppError ? e.code : `not an AppError: ${String(e)}`; }
}

export type World = ReturnType<typeof world>;

export function world(o: { now?: string } = {}) {
  const f: Fakes = makeFakes({ now: o.now ?? '2026-06-01T10:00:00.000Z' });
  f.jira.sampleRefs = [...SAMPLE_REFS];
  const core = testCore();
  const d: AppDeps & Fakes = Object.assign(f, { core });
  return {
    d, f, core,
    /** Tech lead who sees the PW project */
    viewer: (over: Partial<Viewer> = {}): Viewer => ({ person: ANA, isAdmin: false, projects: ['PW'], ...over }),
    /** Jira admin who sees PW */
    admin: (over: Partial<Viewer> = {}): Viewer => ({ person: ADA, isAdmin: true, projects: ['PW'], ...over }),
    /** Finance person (must be added to settings.financeAccountIds) */
    finance: (over: Partial<Viewer> = {}): Viewer => ({ person: FIN, isAdmin: false, projects: ['PW'], ...over }),
    async comp(epic: string, over: Partial<Component> = {}): Promise<Component> {
      const c = newComponent(epic, { name: `Epic ${epic}`, ...over });
      await f.store.upsertComponent(c);
      return c;
    },
    settings: (patch: Partial<Settings>) => f.store.saveSettings(patch),
    brief(over: Partial<IssueBrief> = {}): IssueBrief {
      const b: IssueBrief = { id: '10002', key: 'PW-1502', epicKey: 'PW-1500', projectKey: 'PW', done: false, isSample: false, assignee: BEN, canComment: true, ...over };
      f.jira.setBrief(b);
      return b;
    },
    async question(over: Partial<Omit<StoredQuestion, 'id'>> = {}): Promise<number> {
      return f.store.addQuestion({ epic: 'PW-1500', issue: 'PW-1502', test: 'uncertainty', text: 'In PW-1502: what did each approach measure?',
        status: 'open', outcome: null, askedAt: f.clock.now(), askedOf: BEN, commentId: null, ...over });
    },
    row: (over: Partial<LedgerInput> = {}) => f.store.appendLedger({ epic: 'PW-1500', issue: 'PW-1502', kind: 'quote', text: `text ${f.clock.newId()}`,
      author: BEN, jiraDate: '2026-05-15T16:12:00.000Z', sourceId: `issue:${f.clock.newId()}:description`, supersedes: null, ...over }, f.clock.now()),
    hours: (epic: string, rows: HoursRow[]) => f.store.replaceHours(epic, rows),
    rates: (rates: Rate[]) => f.store.upsertRates(rates),
  };
}

export const T26 = '2026-03-10T10:00:00.000Z';
/** Five real epics with 2026 hours at US$100 an hour: PW-1500 confirmed (10 h), PW-1600 waiting for an answer (8 h),
 *  PW-1700 not confirmed (6 h), PW-1800 confirmed on earlier evidence (5 h) and SEC-1 confirmed in another project (4 h) */
export async function moneyWorld() {
  const w = world({ now: '2026-06-01T10:00:00.000Z' });
  await w.settings({ activeProjects: ['PW', 'SEC'], financeAccountIds: [FIN.key], fiscalYear: 2026, entityName: 'Acme Corp', ein: '12-3456789', businessCode: '541511' });
  await w.rates([rate(BEN, 100)]);
  const research = (key: string) => [{ key, role: 'research' as const, exclusionReason: null }];
  await w.comp('PW-1500', { verdict: 'proof_on_file', inputHash: 'h1', claim: 'confirmed', confirmedInputHash: 'h1', latest: evaluation('proof_on_file', { issues: research('PW-1502') }) });
  await w.comp('PW-1600', { verdict: 'needs_answer', inputHash: 'h6', latest: evaluation('needs_answer', { issues: research('PW-1601') }) });
  await w.comp('PW-1700', { verdict: 'proof_on_file', inputHash: 'h7', latest: evaluation('proof_on_file', { issues: research('PW-1701') }) });
  await w.comp('PW-1800', { verdict: 'proof_on_file', inputHash: 'h8', claim: 'confirmed', confirmedInputHash: 'h0', latest: evaluation('proof_on_file', { issues: research('PW-1801') }) });
  await w.comp('SEC-1', { projectKey: 'SEC', verdict: 'proof_on_file', inputHash: 's1', claim: 'confirmed', confirmedInputHash: 's1', latest: evaluation('proof_on_file', { issues: research('SEC-2') }) });
  await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 10, T26)]);
  await w.hours('PW-1600', [hoursRow('PW-1600', 'PW-1601', BEN, 8, T26)]);
  await w.hours('PW-1700', [hoursRow('PW-1700', 'PW-1701', BEN, 6, T26)]);
  await w.hours('PW-1800', [hoursRow('PW-1800', 'PW-1801', BEN, 5, T26)]);
  await w.hours('SEC-1', [hoursRow('SEC-1', 'SEC-2', BEN, 4, T26)]);
  return w;
}
