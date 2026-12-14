// Example views for each state of each screen, with the Parcelwise sample data.
// Section G is built with buildSectionG (passed in as a parameter: this module does not import it,
// so the UI does not depend on that code). Fictional people and accounts.
import type {
  AdminView, Breakdown, Component, Evaluation, Quote, HoursRow, IssueRole, Job, LedgerRowView, LedgerView, LinkedItem, Money, PanelView, Person,
  Rate, SectionGInput, SectionGTable, SectionGView, TestKey, Verdict,
} from '../../core/types';
import { PARCELWISE } from '../../core/sample/parcelwise';
import type { ProjectOption } from '../shared/api';

// ---- people and rates
// The same people and rates as the sample data (src/core/sample/parcelwise.ts), plus one without a rate.
const ben: Person = { key: 'sample:ben-okoro', name: 'Ben Okoro' };
const lena: Person = { key: 'sample:lena-marsh', name: 'Lena Marsh' };
const sara: Person = { key: 'sample:sara-whitcombe', name: 'Sara Whitcombe' };
const leah: Person = { key: 'sample:leah-moreno', name: 'Leah Moreno' };
const sam: Person = { key: 'sample:sam-ito', name: 'Sam Ito' };   // logged hours and has no rate

const RATES: Rate[] = [
  { person: ben.key, name: ben.name, hourlyCostCents: 9500, rateClass: 'research' },
  { person: lena.key, name: lena.name, hourlyCostCents: 10000, rateClass: 'research' },
  { person: sara.key, name: sara.name, hourlyCostCents: 12000, rateClass: 'supervision' },
  { person: leah.key, name: leah.name, hourlyCostCents: 6400, rateClass: 'support' },
];

// ---- sample projects (epics), with their tickets, roles and hours
interface EpicSpec {
  epic: string; name: string; verdict: Verdict; claim: Component['claim']; reason: string; records: number;
  issues: [key: string, role: IssueRole, hours: [Person, number][]][];
}

// 49(f) draft: only sentences quoted verbatim from the sample data (src/core/sample/parcelwise.ts).
// Epics that exist only in these fixtures have no text of their own: their draft is empty.
const lena0: Person = { key: 'sample:lena-marsh', name: 'Lena Marsh' };
const INFO_SOUGHT: Record<string, Quote[]> = {
  'PW-1388': [
    { issue: 'PW-1388', text: 'The routing vendor confirmed their map matching does not support pings more than 2 minutes apart.',
      source: { kind: 'description', id: 'issue:10388:description', author: null, date: null } },
    { issue: 'PW-1388', text: 'Target for 2.1: mean ETA error under 4 min and p90 under 10 min for stops in the next hour, under 200 ms per update, 10k stops/day per fleet.',
      source: { kind: 'description', id: 'issue:10388:description', author: null, date: null } },
    { issue: 'PW-1390', text: 'Most of the error is the matcher picking the wrong road between pings.',
      source: { kind: 'comment', id: 'comment:20390@2026-03-04T20:00:00Z', author: lena0, date: '2026-03-04T20:00:00Z' } },
  ],
  'PW-1500': [
    { issue: 'PW-1500', text: 'Dispatchers need a plan in under 2 minutes at 10k stops, with time windows and vehicle capacities respected.',
      source: { kind: 'description', id: 'issue:10500:description', author: null, date: null } },
    { issue: 'PW-1501', text: '~80% of the time is in the local search moves, distance matrix is fine.',
      source: { kind: 'comment', id: 'comment:20501@2026-04-09T20:15:00Z', author: { key: 'sample:ben-okoro', name: 'Ben Okoro' }, date: '2026-04-09T20:15:00Z' } },
  ],
};
const infoSoughtText = (epic: string) => (INFO_SOUGHT[epic] ?? []).map((q) => q.text).join(' ');
const EPICS: EpicSpec[] = [
  { epic: 'PW-1388', name: 'ETA prediction under sparse GPS', verdict: 'proof_on_file', claim: 'confirmed', records: 21,
    reason: 'The known method is documented as insufficient and three alternatives were measured against a test set.',
    issues: [['PW-1389', 'research', [[lena, 300], [ben, 100]]], ['PW-1390', 'research', [[lena, 120], [sara, 40]]], ['PW-1391', 'support', [[leah, 80]]]] },
  { epic: 'PW-1500', name: 'Planner speed for 10k-stop days', verdict: 'needs_answer', claim: 'unconfirmed', records: 8,
    reason: '"tried a few things" does not say what was tried or what was unknown.',
    issues: [['PW-1501', 'research', [[ben, 160], [sara, 20]]], ['PW-1502', 'research', [[ben, 120], [lena, 40]]], ['PW-1503', 'support', [[leah, 60]]],
      ['PW-1504', 'excluded', [[ben, 10]]]] },
  { epic: 'PW-1274', name: 'Offline sync for the driver app', verdict: 'proof_on_file', claim: 'confirmed', records: 14,
    reason: 'Conflict handling was unknown at the start and two merge strategies were tested on recorded routes.',
    issues: [['PW-1275', 'research', [[ben, 150], [sara, 10]]], ['PW-1276', 'support', [[leah, 50]]]] },
  { epic: 'PW-1611', name: 'Multi-depot capacity solver', verdict: 'proof_on_file', claim: 'unconfirmed', records: 11,
    reason: 'The capacity limits were unknown and two solver models were compared.',
    issues: [['PW-1612', 'research', [[lena, 100], [sam, 40]]], ['PW-1613', 'support', [[leah, 20]]]] },
  { epic: 'PW-1702', name: 'Geocoder fallback for rural stops', verdict: 'proof_on_file', claim: 'unconfirmed', records: 5,
    reason: 'Match rates on rural addresses were measured for two fallbacks.',
    issues: [['PW-1703', 'research', [[ben, 30]]]] },
  { epic: 'PW-1730', name: 'Route replay tool', verdict: 'proof_on_file', claim: 'confirmed', records: 6,
    reason: 'Replay accuracy was unknown and was measured against recorded drives.',
    issues: [['PW-1731', 'research', [[lena, 25]]]] },
  { epic: 'PW-1420', name: 'Driver chat', verdict: 'routine', claim: 'unconfirmed', records: 4,
    reason: 'A vendor SDK used as its guide documents.',
    issues: [['PW-1421', 'excluded', [[ben, 139]]]] },
];

const ROUTINE_QUOTE = 'followed their React quickstart, call working between two browsers in an afternoon';
const TEST_KEYS: TestKey[] = ['permitted_purpose', 'technological', 'uncertainty', 'experimentation'];

function evaluation(e: EpicSpec): Evaluation {
  const tests = Object.fromEntries(TEST_KEYS.map((k) => [k, { status: e.verdict === 'routine' ? 'not_applicable' : 'shown', quote: null }])) as Evaluation['tests'];
  return {
    verdict: e.verdict, reason: e.reason, evidence: [], tests, questions: [], dropped: [],
    issues: e.issues.map(([key, role]) => ({ key, role, exclusionReason: role === 'excluded' ? 'Routine work' : null })),
    infoSought: INFO_SOUGHT[e.epic] ?? [],
  };
}

function component(e: EpicSpec): Component {
  return {
    epic: e.epic, projectKey: 'PW', name: e.name, isSample: true, type49d: 'All Others', software49e: e.verdict === 'routine' ? null : 'Non-IUS',
    verdict: e.verdict, latest: evaluation(e), inputHash: `hash-${e.epic}`, truncated: false, claim: e.claim, withdrawnReason: null,
    confirmedBy: e.claim === 'confirmed' ? sara : null, confirmedAt: e.claim === 'confirmed' ? '2026-10-02T15:00:00Z' : null,
    confirmedInputHash: e.claim === 'confirmed' ? `hash-${e.epic}` : null, infoSoughtApproved: e.claim === 'confirmed' ? infoSoughtText(e.epic) : null,
    state: 'idle', lastError: null,
  };
}

let worklog = 0;
const HOURS: HoursRow[] = EPICS.flatMap((e) => e.issues.flatMap(([issue, , people]) => people.map(([person, hours]) => ({
  epic: e.epic, issue, worklogId: `wl-${++worklog}`, person, started: '2026-05-04T14:00:00Z', seconds: hours * 3600,
}))));

export const SECTION_G_INPUT: SectionGInput = {
  fiscalYear: 2026, mode: 'sample', components: EPICS.map(component), hours: HOURS, rates: RATES,
  records: Object.fromEntries(EPICS.map((e) => [e.epic, e.records])),
};

// ---- Section G
const hideMoney = <T extends Money>(m: T): T => ({ ...m, researchCents: null, supervisionCents: null, supportCents: null, totalCents: null });

function hideAmounts(t: SectionGTable): SectionGTable {
  return {
    ...t, rows: t.rows.map(hideMoney), aggregate: t.aggregate ? hideMoney(t.aggregate) : null, total: hideMoney(t.total),
    backedCents: null, waitingCents: null,
  };
}

/** What would be left out on freeze, with the hours and amount of each project counted alone (like pendingOf in src/app/freeze.ts). */
function pendingOf(build: (i: SectionGInput) => SectionGTable, components: Component[]): SectionGView['pending'] {
  return components
    .filter((c) => c.verdict === 'needs_answer' || (c.verdict === 'proof_on_file' && c.claim === 'unconfirmed'))
    .map((c) => {
      const alone = build({ ...SECTION_G_INPUT, components: [c] });
      const money = alone.rows[0] ?? alone.aggregate!;
      return {
        epic: c.epic, name: c.name, ...(c.verdict === 'needs_answer'
          ? { kind: 'needs_answer' as const, why: 'Waiting for an answer' }
          : { kind: 'unconfirmed' as const, why: 'Not confirmed' }),
        hours: money.hours, totalCents: money.totalCents,
      };
    });
}

export function sectionGViews(build: (i: SectionGInput) => SectionGTable): Record<'finance' | 'engineer' | 'frozen', SectionGView> {
  const table = build(SECTION_G_INPUT);
  const pending = pendingOf(build, SECTION_G_INPUT.components);
  const finance: SectionGView = {
    canSeeAmounts: true, table, canFreeze: true, freezeNote: null,
    freezeSha: '3b1f9c0e5d7a4f2b8c6e1d0a9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c', frozen: null, pending,
  };
  return {
    finance,
    engineer: {
      ...finance, canSeeAmounts: false, table: hideAmounts(table), canFreeze: false, freezeSha: null,
      freezeNote: 'Only Jira admins and the finance team can freeze the table.',
      pending: pending.map((p) => ({ ...p, totalCents: null })),
    },
    frozen: { ...finance, frozen: { id: 1, at: '2026-12-15T14:00:00Z', by: 'Dana Wu', sha256: '9f2c41d07a1e4c3b8d2f6a0e5b9c7d1e3f4a6b8c0d2e4f6a8b0c2d4e6f807be1' } },
  };
}

/** What a click on PW-1500 opens: its tickets with role, hours and amounts (the hours of PW-1504 do not count). */
export const BREAKDOWN_PLANNER: Breakdown = {
  epic: 'PW-1500',
  issues: [
    { key: 'PW-1501', role: 'research', hours: 180, researchCents: 1520000, supervisionCents: 240000, supportCents: 0, totalCents: 1760000 },
    { key: 'PW-1502', role: 'research', hours: 160, researchCents: 1540000, supervisionCents: 0, supportCents: 0, totalCents: 1540000 },
    { key: 'PW-1503', role: 'support', hours: 60, researchCents: 0, supervisionCents: 0, supportCents: 384000, totalCents: 384000 },
    { key: 'PW-1504', role: 'excluded', hours: 10, researchCents: 0, supervisionCents: 0, supportCents: 0, totalCents: 0 },
  ],
};

// ---- ledger
const LEDGER_ROWS: LedgerRowView[] = [
  { id: 142, kind: 'answer', issue: 'PW-1502', text: 'Tried 3. (1) Caching the distance matrix: no gain…', author: 'Ben Okoro', date: '2026-05-15T19:12:00Z',
    shortHash: '9f2c41d0…7be1', shortPrev: '4a07c3e9…02d5', superseded: false },
  { id: 141, kind: 'question', issue: 'PW-1502', text: 'Two pull requests were closed without merge. What did each approach measure, and why wasn\'t it enough?',
    author: 'Uncertainty Ledger', date: '2026-05-15T18:41:00Z', shortHash: '4a07c3e9…02d5', shortPrev: 'c81d5e20…9a3f', superseded: false },
  { id: 140, kind: 'link', issue: 'PW-1502', text: 'PR #2214 Or-opt with neighbor lists. Closed without merge', author: 'Ben Okoro', date: '2026-05-14T16:00:00Z',
    shortHash: 'c81d5e20…9a3f', shortPrev: '77ab0f13…e410', superseded: false },
  { id: 138, kind: 'quote', issue: 'PW-1501', text: '~80% of the time is in the local search moves', author: 'Ben Okoro', date: '2026-04-09T13:20:00Z',
    shortHash: '77ab0f13…e410', shortPrev: '0b9e44c1…5d28', superseded: false },
];

type LedgerComponent = LedgerView['components'][number];
function ledgerRow(e: EpicSpec, patch: Partial<LedgerComponent> = {}): LedgerComponent {
  return {
    epic: e.epic, name: e.name, type49d: 'All Others', software49e: e.verdict === 'routine' ? null : 'Non-IUS',
    verdict: e.verdict, state: 'idle', inputHash: `hash-${e.epic}`, records: e.records,
    openQuestions: e.verdict === 'needs_answer' ? 1 : 0, waitingFor: e.verdict === 'needs_answer' ? ben.name : null, claim: e.claim,
    confirmedLabel: e.claim === 'confirmed' ? 'Confirmed by Sara Whitcombe, Oct 2' : null,
    canConfirm: e.verdict === 'proof_on_file', needsReconfirm: false,
    routineQuote: e.verdict === 'routine' ? ROUTINE_QUOTE : null, infoSought: infoSoughtText(e.epic), ...patch,
  };
}
const spec = (epic: string) => EPICS.find((e) => e.epic === epic)!;

const LEDGER_BASE: LedgerView = {
  setup: 'ready', mode: 'sample', hasSample: true, hasReal: false, isAdmin: true, fiscalYear: 2026, entityName: 'Parcelwise Inc.',
  components: [
    ledgerRow(spec('PW-1388')), ledgerRow(spec('PW-1500')), ledgerRow(spec('PW-1274')), ledgerRow(spec('PW-1611')),
    ledgerRow(spec('PW-1702'), { state: 'evaluating' }), ledgerRow(spec('PW-1730'), { needsReconfirm: true }), ledgerRow(spec('PW-1420')),
  ],
  latest: LEDGER_ROWS, chain: { ok: true, rows: 69, brokenEpic: null },
};

const EMPTY: LedgerView = { ...LEDGER_BASE, setup: 'empty', hasSample: false, components: [], latest: [], chain: { ok: true, rows: 0, brokenEpic: null } };

export const LEDGER_VIEWS: Record<'emptyAdmin' | 'emptyViewer' | 'sample' | 'both' | 'chainBroken', LedgerView> = {
  emptyAdmin: EMPTY,
  emptyViewer: { ...EMPTY, isAdmin: false },
  sample: LEDGER_BASE,
  both: {
    ...LEDGER_BASE, mode: 'real', hasReal: true, isAdmin: false, entityName: 'Acme Robotics Inc.', latest: [],
    components: [{
      epic: 'ACR-210', name: 'Grip planning for soft parts', type49d: 'All Others', software49e: null,
      verdict: 'needs_answer', state: 'idle', inputHash: 'hash-ACR-210', records: 3,
      openQuestions: 2, waitingFor: 'Rosa Diaz', claim: 'unconfirmed', confirmedLabel: null, canConfirm: false, needsReconfirm: false,
      routineQuote: null, infoSought: '',
    }],
    chain: { ok: true, rows: 3, brokenEpic: null },
  },
  chainBroken: { ...LEDGER_BASE, chain: { ok: false, rows: 69, brokenEpic: 'PW-1500' } },
};

// ---- ticket block
const PR_2207: LinkedItem = { issue: 'PW-1502', kind: 'pull_request', id: 'pr-2207', title: '#2207 Parallel 2-opt moves', state: 'DECLINED', detail: null,
  url: 'https://github.com/parcelwise/dispatch/pull/2207', author: 'Ben Okoro', date: '2026-05-12T17:00:00Z' };
const PR_2214: LinkedItem = { ...PR_2207, id: 'pr-2214', title: '#2214 Or-opt with neighbor lists', url: 'https://github.com/parcelwise/dispatch/pull/2214',
  date: '2026-05-14T16:00:00Z' };

const QUESTION = { id: 7, text: 'In PW-1502: two pull requests were closed without merge. What did each approach measure, and why wasn\'t it enough?', askedAt: '2026-05-15T18:41:00Z' };
const SAMPLE_ANSWER = PARCELWISE.sampleAnswer;

const TESTS_NEEDS: PanelView['tests'] = [
  { key: 'permitted_purpose', label: 'Permitted purpose', status: 'shown', quote: 'Dispatchers need a plan in under 2 minutes at 10k stops', source: 'PW-1500, Apr 6', backedBy: null },
  { key: 'technological', label: 'Technological in nature', status: 'shown', quote: '~80% of the time is in the local search moves', source: 'PW-1501, Apr 9', backedBy: null },
  { key: 'uncertainty', label: 'Technical uncertainty', status: 'missing', quote: null, source: null, backedBy: null },
  { key: 'experimentation', label: 'Process of experimentation', status: 'missing', quote: 'tried a few things, the obvious ones didn\'t help much', source: 'PW-1502, May 15',
    backedBy: 'Related: 2 pull requests closed without merge' },
];
const TESTS_PROOF: PanelView['tests'] = [
  TESTS_NEEDS[0]!, TESTS_NEEDS[1]!,
  { key: 'uncertainty', label: 'Technical uncertainty', status: 'shown', quote: 'We don\'t know yet if any local search can hit 2 min with windows respected', source: 'PW-1502, May 15', backedBy: null },
  { key: 'experimentation', label: 'Process of experimentation', status: 'shown', quote: 'Parallel 2-opt moves: 14 min to 9 min at 5k stops, still times out at 10k', source: 'PW-1502, May 15',
    backedBy: 'Related: 2 pull requests closed without merge' },
];

const OUTSIDE: PanelView = {
  state: 'no_epic', message: null, epic: null, verdict: null, reason: null, tests: [], questions: [], canAnswer: true, sampleAnswer: null,
  isSample: false, truncated: false, ledger: [], links: 'not_loaded', hoursHint: null,
};

const READY_NEEDS: PanelView = {
  state: 'ready', message: null, epic: { key: 'PW-1500', name: 'Planner speed for 10k-stop days' }, verdict: 'needs_answer',
  reason: '"tried a few things" does not say what was tried or what was unknown.', tests: TESTS_NEEDS, questions: [QUESTION], canAnswer: true,
  sampleAnswer: SAMPLE_ANSWER, isSample: true, truncated: false, ledger: LEDGER_ROWS.slice(1, 3), links: [PR_2207, PR_2214], hoursHint: null,
};

const ANSWERED: PanelView = { ...READY_NEEDS, questions: [], ledger: LEDGER_ROWS.slice(0, 3) };

export const PANEL_STATES: Record<PanelView['state'], PanelView> = {
  no_epic: { ...OUTSIDE, message: 'This ticket is not part of an epic. Add it to an epic to track proof.' },
  inactive_project: { ...OUTSIDE, state: 'inactive_project', message: 'Uncertainty Ledger is not active in this project. A Jira admin can activate it in the app settings.' },
  not_evaluated: { ...OUTSIDE, state: 'not_evaluated', epic: { key: 'ACR-210', name: 'Grip planning for soft parts' }, links: [] },
  queued: { ...ANSWERED, state: 'queued' },
  evaluating: { ...ANSWERED, state: 'evaluating' },
  ready: READY_NEEDS,
  error: { ...READY_NEEDS, state: 'error', message: 'Could not evaluate. Try again.' },
  budget_day: { ...READY_NEEDS, state: 'budget_day', message: 'Daily evaluation limit reached. It resets tomorrow.' },
  budget_total: { ...READY_NEEDS, state: 'budget_total', message: 'This site reached its evaluation limit.' },
  paused: { ...READY_NEEDS, state: 'paused', message: 'Evaluation is paused.' },
};

export const PANEL_VARIANTS: Record<'proof' | 'routine' | 'cannotAnswer' | 'linksUnavailable' | 'linksEmpty' | 'hoursHint' | 'truncated', PanelView> = {
  proof: { ...ANSWERED, verdict: 'proof_on_file', reason: 'All four tests are backed by quotes from the tickets.', tests: TESTS_PROOF, sampleAnswer: null },
  routine: {
    ...OUTSIDE, state: 'ready', epic: { key: 'PW-1420', name: 'Driver chat' }, verdict: 'routine', isSample: true, links: [],
    reason: 'The label says R&D. The comments show a vendor SDK used as its guide documents.',
    tests: TESTS_NEEDS.map((t) => ({ ...t, status: 'not_applicable' as const, quote: null, source: null, backedBy: null })),
    ledger: [{ id: 96, kind: 'quote', issue: 'PW-1421', text: ROUTINE_QUOTE, author: 'Ben Okoro', date: '2026-03-03T15:00:00Z',
      shortHash: '1c2d3e4f…aa01', shortPrev: '0f0e0d0c…bb02', superseded: false }],
  },
  cannotAnswer: { ...READY_NEEDS, canAnswer: false },
  linksUnavailable: { ...READY_NEEDS, links: 'unavailable' },
  linksEmpty: { ...READY_NEEDS, links: [] },
  hoursHint: { ...ANSWERED, hoursHint: 'This ticket is done with no hours logged. Log them in Jira so they count.' },
  truncated: { ...READY_NEEDS, truncated: true },
};

// ---- admin page and sample data loading
export const ADMIN_VIEW: AdminView = {
  settings: { fiscalYear: 2026, entityName: 'Acme Robotics Inc.', ein: '12-3456789', businessCode: '541511', activeProjects: ['ACR'],
    financeAccountIds: ['712020:00000000-demo-finance'] },
  projects: [{ key: 'ACR', name: 'Acme Robotics' }, { key: 'PW', name: 'Parcelwise sample' }, { key: 'OPS', name: 'Operations' }],
  people: [
    { person: { key: '712020:00000000-demo-rosa', name: 'Rosa Diaz' }, hours: 212, rate: { person: '712020:00000000-demo-rosa', name: 'Rosa Diaz', hourlyCostCents: 9800, rateClass: 'research' } },
    { person: { key: '712020:00000000-demo-omar', name: 'Omar Haddad' }, hours: 48, rate: null },
    { person: ben, hours: 709, rate: RATES[0]! },
  ],
  usage: { today: 3, total: 12 },
};

export const SEED_PROJECTS: ProjectOption[] = [
  { key: 'PW', name: 'Parcelwise sample', hasEpicType: true },
  { key: 'SD', name: 'Service desk', hasEpicType: false },
];

const seedJob = (status: Job['status'], progress: string, error: string | null = null): Job =>
  ({ id: 5, kind: 'seed', key: 'PW', status, data: null, progress, error });
export const SEED_JOBS: Job[] = [
  seedJob('queued', ''),
  seedJob('running', 'Creating tickets (7 of 19)'),
  seedJob('running', 'Evaluating (1 of 3)'),
  seedJob('done', 'Ready'),
  seedJob('failed', 'Evaluation failed for 1 epic. Try again.', 'Evaluation failed for 1 epic. Try again.'),
];
