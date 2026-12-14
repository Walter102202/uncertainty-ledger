import { describe, expect, it } from 'vitest';
import { defaultYear, panelTests, resolveMode, shortDate, shortHash, toRowView } from '../../src/app/views';
import type { Evaluation, LedgerRow, LinkedItem, Quote, Settings } from '../../src/core/types';
import { epicSnapshot } from '../fakes';
import { freezeYear } from '../../src/app/freeze';

const settings = (over: Partial<Settings> = {}): Settings => ({
  fiscalYear: null, entityName: '', ein: '', businessCode: '', activeProjects: [], financeAccountIds: [], ...over,
});
const H1 = 'a'.repeat(8) + '0'.repeat(52) + 'beef';
const H0 = '1234567890' + '0'.repeat(50) + 'cafe';

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  id: 7, n: 3, epic: 'PW-1500', issue: 'PW-1502', kind: 'answer', text: 'Tried 3.',
  author: { key: 'acc-ben', name: 'Ben Okoro' }, jiraDate: '2026-05-15T16:12:00.000Z', sourceId: 'comment:1@x', supersedes: null,
  capturedAt: '2026-05-15T16:12:05.000Z', contentHash: 'c'.repeat(64), prevHash: H0, rowHash: H1, ...over,
});

const quote = (issue: string, text: string, date: string | null): Quote => ({
  issue, text, source: { kind: 'comment', id: `comment:1@${date}`, author: null, date },
});
const fixture = (over: Partial<Evaluation> = {}): Evaluation => ({
  verdict: 'proof_on_file', reason: 'r', evidence: [],
  tests: {
    permitted_purpose: { status: 'shown', quote: quote('PW-1500', 'Dispatchers need a plan in under 2 minutes', '2026-04-06T10:00:00.000Z') },
    technological: { status: 'shown', quote: quote('PW-1501', '~80% of the time is in the local search moves', '2026-04-09T10:00:00.000Z') },
    uncertainty: { status: 'missing', quote: null },
    experimentation: { status: 'shown', quote: quote('PW-1502', 'Parallel 2-opt moves', '2026-05-15T16:12:00.000Z') },
  },
  issues: [], questions: [], infoSought: [], dropped: [], ...over,
});
const pr = (issue: string, state: string): LinkedItem => ({
  issue, kind: 'pull_request', id: `${issue}-${state}-${Math.random()}`, title: 't', state, detail: null, url: null, author: null, date: null,
});

describe('shortDate', () => {
  it('writes month and day in UTC, in English', () => {
    expect(shortDate('2026-05-15T23:59:00.000Z')).toBe('May 15');
    expect(shortDate('2026-01-02')).toBe('Jan 2');
  });
});

describe('shortHash', () => {
  it('joins the first 8 and last 4 characters with an ellipsis', () => {
    expect(shortHash(H1)).toBe('aaaaaaaa…beef');
  });
});

describe('toRowView', () => {
  it('uses the Jira date when there is one and the author name', () => {
    const v = toRowView(row(), new Set());
    expect(v).toEqual({
      id: 7, kind: 'answer', issue: 'PW-1502', text: 'Tried 3.', author: 'Ben Okoro',
      date: '2026-05-15T16:12:00.000Z', shortHash: 'aaaaaaaa…beef', shortPrev: '12345678…cafe', superseded: false,
    });
  });
  it('falls back to the capture date and marks superseded rows', () => {
    const v = toRowView(row({ jiraDate: null }), new Set([7]));
    expect(v.date).toBe('2026-05-15T16:12:05.000Z');
    expect(v.superseded).toBe(true);
  });
});

describe('panelTests', () => {
  it('gives the four IRS tests in order, with labels, quote and source', () => {
    const t = panelTests(fixture(), []);
    expect(t.map((x) => x.label)).toEqual(['Permitted purpose', 'Technological in nature', 'Technical uncertainty', 'Process of experimentation']);
    expect(t[0]).toEqual({ key: 'permitted_purpose', label: 'Permitted purpose', status: 'shown',
      quote: 'Dispatchers need a plan in under 2 minutes', source: 'PW-1500, Apr 6', backedBy: null });
    expect(t[2]).toEqual({ key: 'uncertainty', label: 'Technical uncertainty', status: 'missing', quote: null, source: null, backedBy: null });
  });
  it('a quote without a date names only the ticket', () => {
    const e = fixture();
    e.tests.technological.quote = quote('PW-1501', 'x', null);
    expect(panelTests(e, [])[1]!.source).toBe('PW-1501');
  });
  it('backs experimentation with the declined pull requests of its quote ticket only', () => {
    const links = [pr('PW-1502', 'DECLINED'), pr('PW-1502', 'DECLINED'), pr('PW-1502', 'MERGED'), pr('PW-1501', 'DECLINED')];
    const t = panelTests(fixture(), links);
    expect(t[3]!.backedBy).toBe('Related: 2 pull requests closed without merge');
    expect(t[1]!.backedBy).toBeNull();
  });
  it('uses the singular for one pull request and nothing for none', () => {
    expect(panelTests(fixture(), [pr('PW-1502', 'DECLINED')])[3]!.backedBy).toBe('Related: 1 pull request closed without merge');
    expect(panelTests(fixture(), [pr('PW-1502', 'OPEN')])[3]!.backedBy).toBeNull();
  });
  it('a declined deployment or team link does not count', () => {
    const notPr: LinkedItem = { ...pr('PW-1502', 'DECLINED'), kind: 'deployment' };
    expect(panelTests(fixture(), [notPr])[3]!.backedBy).toBeNull();
  });
});

describe('resolveMode', () => {
  it('keeps the mode the interface asked for', () => {
    expect(resolveMode('real', true, false)).toBe('real');
  });
  it('defaults to sample only when there is sample data and no real data', () => {
    expect(resolveMode(undefined, true, false)).toBe('sample');
    expect(resolveMode(undefined, true, true)).toBe('real');
    expect(resolveMode(undefined, false, false)).toBe('real');
  });
});

describe('defaultYear', () => {
  it('is 2026 for the sample, whatever the settings say', () => {
    expect(defaultYear('sample', settings({ fiscalYear: 2025 }), '2027-03-01T00:00:00.000Z')).toBe(2026);
  });
  it('is the fiscal year in settings for real data, or the current UTC year', () => {
    expect(defaultYear('real', settings({ fiscalYear: 2025 }), '2027-03-01T00:00:00.000Z')).toBe(2025);
    expect(defaultYear('real', settings(), '2027-01-01T00:30:00.000Z')).toBe(2027);
  });
});

// ---- use cases, against the doubles
import {
  getAdminView, getBreakdown, getLedgerView, getPanelView, getSectionGView, listProjects, saveRates, saveSettings,
} from '../../src/app/views';
import { startSeed } from '../../src/app/seedSample';
import { buildSectionG } from '../../src/core/sectiong/table';
import { PARCELWISE } from '../../src/core/sample/parcelwise';
import { ADA, BEN, FIN, KIM, T26, codeOf, evaluation, hoursRow, moneyWorld, quote as q, rate, world, type World } from './world';

const NOW = '2026-06-01T10:00:00.000Z';

/** Tickets the viewer sees in Jira today (the views only show sentences from visible tickets). Project: the key prefix */
function seeTickets(w: World, keys: string[]): void {
  for (const [k, key] of keys.entries()) {
    if (w.f.jira.briefs.has(key)) continue;
    w.f.jira.setBrief({ id: `4000${k}`, key, epicKey: null, projectKey: key.split('-')[0]!, done: false, isSample: false, assignee: null, canComment: true });
  }
}

/** The ticket and its epic, both visible to the viewer and in the same project, and the other tickets the test result quotes */
async function panelWorld(over: Parameters<World['brief']>[0] = {}) {
  const w = world({ now: NOW });
  await w.settings({ activeProjects: ['PW'] });
  const b = w.brief(over);
  if (b.epicKey && b.epicKey !== b.key) {
    w.f.jira.setBrief({ ...b, id: `${b.id}-epic`, key: b.epicKey, epicKey: b.epicKey, done: false, assignee: null });
  }
  seeTickets(w, ['PW-1501']);
  return w;
}

describe('getPanelView', () => {
  it('a ticket the viewer cannot see in Jira is FORBIDDEN', async () => {
    const w = await panelWorld();
    w.f.jira.hiddenFromUser.add('PW-1502');
    expect(await codeOf(getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' }))).toBe('FORBIDDEN');
  });

  describe('panel_states', () => {
    it('no_epic', async () => {
      const w = await panelWorld({ epicKey: null });
      const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
      expect(p).toMatchObject({ state: 'no_epic', message: 'This ticket is not part of an epic. Add it to an epic to track proof.', epic: null, tests: [] });
    });
    it('inactive_project', async () => {
      const w = await panelWorld();
      await w.settings({ activeProjects: [] });
      const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
      expect(p).toMatchObject({ state: 'inactive_project', message: 'Uncertainty Ledger is not active in this project. A Jira admin can activate it in the app settings.' });
    });
    it('not_evaluated, when the epic has no result yet', async () => {
      const w = await panelWorld();
      const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
      expect(p).toMatchObject({ state: 'not_evaluated', message: null, epic: { key: 'PW-1500', name: 'PW-1500' }, verdict: null, tests: [] });
    });
    it.each(['queued', 'evaluating'] as const)('%s keeps showing the previous result', async (state) => {
      const w = await panelWorld();
      await w.comp('PW-1500', { state, verdict: 'needs_answer', latest: evaluation('needs_answer') });
      const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
      expect(p).toMatchObject({ state, message: null, verdict: 'needs_answer' });
      expect(p.tests).toHaveLength(4);
    });
    it('ready, with the result, its reason and the four tests', async () => {
      const w = await panelWorld();
      await w.comp('PW-1500', { name: 'Planner speed', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
      const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
      expect(p).toMatchObject({ state: 'ready', message: null, epic: { key: 'PW-1500', name: 'Planner speed' }, verdict: 'proof_on_file', reason: 'Reason for proof_on_file' });
      expect(p.tests.map((t) => t.status)).toEqual(['shown', 'shown', 'shown', 'shown']);
    });
    it.each([
      ['error', 'Could not evaluate. Try again.'],
      ['budget_day', 'Daily evaluation limit reached. It resets tomorrow.'],
      ['budget_total', 'This site reached its evaluation limit.'],
    ] as const)('%s has its fixed message', async (state, message) => {
      const w = await panelWorld();
      await w.comp('PW-1500', { state });
      expect(await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' })).toMatchObject({ state, message });
    });
    it('paused, when evaluation is switched off in the code', async () => {
      const w = await panelWorld();
      w.core.evaluationPaused = true;
      await w.comp('PW-1500', { verdict: 'needs_answer', latest: evaluation('needs_answer') });
      expect(await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' })).toMatchObject({ state: 'paused', message: 'Evaluation is paused.', verdict: 'needs_answer' });
    });
  });

  it('a sample ticket is shown even when its project is not activated', async () => {
    const w = await panelWorld({ isSample: true, projectKey: 'SBX', key: 'SBX-7', epicKey: 'SBX-1' });
    await w.settings({ activeProjects: [] });
    expect(await getPanelView(w.d, w.viewer({ projects: ['SBX'] }), { issueKey: 'SBX-7' })).toMatchObject({ state: 'not_evaluated', isSample: true });
  });

  it('shows the open questions of this ticket even if they could not be posted as a comment', async () => {
    const w = await panelWorld();
    await w.question({ commentId: null, askedAt: '2026-05-15T15:41:00.000Z' });
    await w.question({ issue: 'PW-1501', text: 'other ticket' });
    await w.question({ text: 'already answered', status: 'answered' });
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.questions).toEqual([{ id: 1, text: 'In PW-1502: what did each approach measure?', askedAt: '2026-05-15T15:41:00.000Z' }]);
    expect(p.canAnswer).toBe(true);
  });

  it('cannot answer without an open question or without permission to comment', async () => {
    const w = await panelWorld({ canComment: false });
    await w.question();
    expect((await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' })).canAnswer).toBe(false);
    const w2 = await panelWorld();
    expect((await getPanelView(w2.d, w2.viewer(), { issueKey: 'PW-1502' })).canAnswer).toBe(false);
  });

  it('offers the sample answer only on a sample ticket with an open question', async () => {
    const w = await panelWorld({ isSample: true });
    await w.question();
    expect((await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' })).sampleAnswer).toBe(PARCELWISE.sampleAnswer);
    const real = await panelWorld();
    await real.question();
    expect((await getPanelView(real.d, real.viewer(), { issueKey: 'PW-1502' })).sampleAnswer).toBeNull();
    const noQuestion = await panelWorld({ isSample: true });
    expect((await getPanelView(noQuestion.d, noQuestion.viewer(), { issueKey: 'PW-1502' })).sampleAnswer).toBeNull();
  });

  it('asks for hours on a done ticket without any, and only then', async () => {
    const done = await panelWorld({ done: true });
    await done.comp('PW-1500', { verdict: 'needs_answer', latest: evaluation('needs_answer') });
    expect((await getPanelView(done.d, done.viewer(), { issueKey: 'PW-1502' })).hoursHint)
      .toBe('This ticket is done with no hours logged in FY2026. Log them in Jira so they count.');
    await done.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 3)]);
    expect((await getPanelView(done.d, done.viewer(), { issueKey: 'PW-1502' })).hoursHint).toBeNull();
    const open = await panelWorld({ done: false });
    expect((await getPanelView(open.d, open.viewer(), { issueKey: 'PW-1502' })).hoursHint).toBeNull();
  });

  it('lists the latest five ledger rows of this ticket, newest first', async () => {
    const w = await panelWorld();
    for (let k = 0; k < 6; k++) await w.row({ text: `quote ${k}` });
    await w.row({ issue: 'PW-1501', text: 'other ticket' });
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.ledger.map((r) => r.text)).toEqual(['quote 5', 'quote 4', 'quote 3', 'quote 2', 'quote 1']);
  });

  it('marks a ledger row that a later row supersedes', async () => {
    const w = await panelWorld();
    const old = await w.row({ kind: 'answer', text: 'v1' });
    await w.row({ kind: 'answer', text: 'v2', supersedes: old.id });
    const rows = (await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' })).ledger;
    expect(rows.map((r) => [r.text, r.superseded])).toEqual([['v2', false], ['v1', true]]);
  });

  it('backs experimentation with the stored pull requests closed without merge', async () => {
    const w = await panelWorld();
    await w.comp('PW-1500', { verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    const pr = (id: string) => ({ issue: 'PW-1502', kind: 'pull_request' as const, id, title: id, state: 'DECLINED', detail: null, url: null, author: null, date: null });
    await w.f.store.upsertLinks('PW-1500', 'PW-1502', [pr('#2207'), pr('#2214')]);
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.tests[3]!.backedBy).toBe('Related: 2 pull requests closed without merge');
    expect(p.links).toBe('not_loaded');
  });
});

// ---- Ledger
async function ledgerWorld() {
  const w = world({ now: NOW });
  await w.settings({ activeProjects: ['PW', 'SEC'] });
  await w.comp('PW-1500', { verdict: 'needs_answer', latest: evaluation('needs_answer') });
  await w.comp('SEC-1', { projectKey: 'SEC', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
  await w.row({ epic: 'PW-1500', text: 'pw row' });
  await w.row({ epic: 'SEC-1', issue: 'SEC-2', text: 'secret row' });
  seeTickets(w, ['PW-1502', 'SEC-2']);
  return w;
}

describe('getLedgerView', () => {
  it('ledger_view_hides_projects_the_viewer_cannot_see', async () => {
    const w = await ledgerWorld();
    const v = await getLedgerView(w.d, w.viewer({ projects: ['PW'] }), {});
    expect(v.components.map((c) => c.epic)).toEqual(['PW-1500']);
    expect(v.latest.map((r) => r.text)).toEqual(['pw row']);
    expect(v.chain).toEqual({ ok: true, rows: 1, brokenEpic: null });
  });

  it('ledger_view_empty_install', async () => {
    const w = world({ now: NOW });
    const v = await getLedgerView(w.d, w.admin(), {});
    expect(v).toMatchObject({ setup: 'empty', mode: 'real', hasSample: false, hasReal: false, isAdmin: true, components: [], latest: [] });
  });

  it('with only sample data, opens the sample in FY2026 under the sample company', async () => {
    const w = world({ now: '2027-02-01T00:00:00.000Z' });
    await w.comp('SBX-1', { projectKey: 'SBX', isSample: true, verdict: 'routine', latest: evaluation('routine') });
    const v = await getLedgerView(w.d, w.viewer({ projects: ['SBX'] }), {});
    expect(v).toMatchObject({ setup: 'ready', mode: 'sample', hasSample: true, hasReal: false, fiscalYear: 2026, entityName: 'Parcelwise Inc.' });
    expect(v.components.map((c) => c.epic)).toEqual(['SBX-1']);
  });

  it('real mode leaves out sample epics and epics of projects that are not activated', async () => {
    const w = await ledgerWorld();
    await w.settings({ activeProjects: ['PW'], entityName: 'Acme Corp', fiscalYear: 2026 });
    await w.comp('PW-77', { isSample: true, verdict: 'routine' });
    const v = await getLedgerView(w.d, w.viewer({ projects: ['PW', 'SEC'] }), { mode: 'real' });
    expect(v.components.map((c) => c.epic)).toEqual(['PW-1500']);
    expect(v).toMatchObject({ mode: 'real', hasSample: true, hasReal: true, entityName: 'Acme Corp', fiscalYear: 2026 });
  });

  it('fills each row: records, open questions, who it waits for, confirmation and 49(f)', async () => {
    const w = world({ now: NOW });
    await w.settings({ activeProjects: ['PW'] });
    await w.comp('PW-1500', { verdict: 'needs_answer', latest: evaluation('needs_answer', { infoSought: [q('PW-1502', 'Whether'), q('PW-1502', 'it scales')] }) });
    await w.comp('PW-1600', { verdict: 'proof_on_file', inputHash: 'h2', claim: 'confirmed', confirmedInputHash: 'h1', confirmedAt: '2026-10-02T09:00:00.000Z', type49d: 'Product', software49e: 'Non-IUS',
      confirmedBy: ADA, infoSoughtApproved: 'Approved text', latest: evaluation('proof_on_file', { infoSought: [q('PW-1601', 'Newer draft')] }) });
    await w.comp('PW-1700', { verdict: 'routine', latest: evaluation('routine', { evidence: [q('PW-1701', 'followed their React quickstart'), q('PW-1701', 'second')] }) });
    await w.question({ askedAt: '2026-05-16T00:00:00.000Z', askedOf: KIM });
    await w.question({ askedAt: '2026-05-15T00:00:00.000Z', askedOf: BEN });
    await w.row({ epic: 'PW-1500' });
    await w.row({ epic: 'PW-1500' });
    seeTickets(w, ['PW-1502', 'PW-1601', 'PW-1701']);
    const v = await getLedgerView(w.d, w.viewer(), {});
    const [a, b, c] = v.components;
    expect(a).toMatchObject({ epic: 'PW-1500', records: 2, openQuestions: 2, waitingFor: 'Ben Okoro', claim: 'unconfirmed', confirmedLabel: null,
      canConfirm: false, needsReconfirm: false, routineQuote: null, infoSought: 'Whether it scales' });
    expect(a).toMatchObject({ type49d: 'All Others', software49e: null });
    expect(b).toMatchObject({ epic: 'PW-1600', type49d: 'Product', software49e: 'Non-IUS', records: 0, openQuestions: 0, waitingFor: null, confirmedLabel: 'Confirmed, Oct 2',
      canConfirm: true, needsReconfirm: true, infoSought: 'Approved text' });
    expect(c).toMatchObject({ epic: 'PW-1700', verdict: 'routine', routineQuote: 'followed their React quickstart', canConfirm: false });
  });

  it('labels a withdrawn project with its reason', async () => {
    const w = world({ now: NOW });
    await w.settings({ activeProjects: ['PW'] });
    await w.comp('PW-1500', { verdict: 'proof_on_file', claim: 'withdrawn', withdrawnReason: 'Customer funded' });
    expect((await getLedgerView(w.d, w.viewer(), {})).components[0]!.confirmedLabel).toBe('Withdrawn: Customer funded');
  });

  it('shows the latest ten rows across the visible epics, newest first', async () => {
    const w = await ledgerWorld();
    for (let k = 0; k < 12; k++) await w.row({ epic: 'PW-1500', text: `r${k}` });
    const v = await getLedgerView(w.d, w.viewer({ projects: ['PW'] }), {});
    expect(v.latest.map((r) => r.text)).toEqual(['r11', 'r10', 'r9', 'r8', 'r7', 'r6', 'r5', 'r4', 'r3', 'r2']);
  });

  it('checks each chain against the heads saved by frozen tables', async () => {
    const w = await ledgerWorld();
    await w.f.store.saveFrozen({ fiscalYear: 2026, mode: 'real', at: NOW, by: FIN, entity: { name: '', ein: '', businessCode: '' },
      table: buildSectionG({ fiscalYear: 2026, mode: 'real', components: [], hours: [], rates: [], records: {} }),
      heads: { 'PW-1500': { n: 3, rowHash: 'f'.repeat(64) } }, sha256: 'x' });
    const v = await getLedgerView(w.d, w.viewer({ projects: ['PW', 'SEC'] }), {});
    expect(v.chain).toEqual({ ok: false, rows: 2, brokenEpic: 'PW-1500' });
  });
});

// ---- Section G
describe('getSectionGView', () => {
  it('finance sees amounts for the projects it can see', async () => {
    const w = await moneyWorld();
    const v = await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {});
    expect(v.canSeeAmounts).toBe(true);
    expect(v.table.total.totalCents).toBe(330_000);
    expect(v.table.fiscalYear).toBe(2026);
    expect(v.canFreeze).toBe(true);
    expect(v.freezeNote).toBeNull();
  });

  it('non_finance_viewer_gets_null_amounts', async () => {
    const w = await moneyWorld();
    const v = await getSectionGView(w.d, w.viewer({ projects: ['PW', 'SEC'] }), {});
    expect(v.canSeeAmounts).toBe(false);
    expect(v.table.total).toMatchObject({ hours: 33, researchCents: null, supervisionCents: null, supportCents: null, totalCents: null });
    expect(v.table.rows.length).toBeGreaterThan(0);
    expect(v.table.rows.every((r) => r.totalCents === null && r.researchCents === null && r.hours > 0)).toBe(true);
    expect(v.table.backedCents).toBeNull();
    expect(v.table.waitingCents).toBeNull();
    expect(v.pending.length).toBeGreaterThan(0);
    expect(v.pending.every((p) => p.totalCents === null)).toBe(true);
    expect(v.pending.map((p) => [p.epic, p.hours])).toEqual([['PW-1600', 8], ['PW-1700', 6], ['PW-1800', 5]]);
    expect(v.canFreeze).toBe(false);
    expect(v.freezeNote).toBe('Only Jira admins and the finance team can freeze and export the table.');
  });

  it('builds the table only with the projects the viewer can see, and then cannot freeze', async () => {
    const w = await moneyWorld();
    const v = await getSectionGView(w.d, w.finance({ projects: ['PW'] }), {});
    expect(v.table.total.totalCents).toBe(290_000);
    expect(v.canFreeze).toBe(false);
    expect(v.freezeNote).toBe("You can't see every project in this table. Ask a Jira admin to freeze it.");
  });

  it('lists what would be left out of a freeze, with its amount', async () => {
    const w = await moneyWorld();
    const v = await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {});
    expect(v.pending).toEqual([
      { epic: 'PW-1600', name: 'Epic PW-1600', kind: 'needs_answer', why: 'Waiting for an answer', hours: 8, totalCents: 80_000 },
      { epic: 'PW-1700', name: 'Epic PW-1700', kind: 'unconfirmed', why: 'Not confirmed', hours: 6, totalCents: 60_000 },
      { epic: 'PW-1800', name: 'Epic PW-1800', kind: 'outdated_confirmation', why: 'Changed since confirmation', hours: 5, totalCents: 50_000 },
    ]);
  });

  it('shows the latest frozen table of that year and mode', async () => {
    const w = await moneyWorld();
    expect((await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {})).frozen).toBeNull();
    const id = await w.f.store.saveFrozen({ fiscalYear: 2026, mode: 'real', at: NOW, by: FIN, entity: { name: '', ein: '', businessCode: '' },
      table: buildSectionG({ fiscalYear: 2026, mode: 'real', components: [], hours: [], rates: [], records: {} }), heads: {}, sha256: 'abc' });
    expect((await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {})).frozen).toEqual({ id, at: NOW, by: 'Fay Ito', sha256: 'abc' });
  });

  it('the sample table never takes real projects, and the real one never takes the sample', async () => {
    const w = await moneyWorld();
    await w.comp('SBX-1', { projectKey: 'SBX', isSample: true, verdict: 'proof_on_file', latest: evaluation('proof_on_file', { issues: [{ key: 'SBX-2', role: 'research', exclusionReason: null }] }) });
    await w.hours('SBX-1', [hoursRow('SBX-1', 'SBX-2', BEN, 1, T26)]);
    const sample = await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC', 'SBX'] }), { mode: 'sample' });
    expect(sample.table.total.totalCents).toBe(10_000);
    const real = await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC', 'SBX'] }), { mode: 'real' });
    expect(real.table.total.totalCents).toBe(330_000);
  });
});

describe('getBreakdown', () => {
  async function breakdownWorld() {
    const w = await moneyWorld();
    await w.rates([rate(KIM, 50, 'support')]);
    await w.comp('PW-1500', { verdict: 'proof_on_file', latest: evaluation('proof_on_file', { issues: [
      { key: 'PW-1502', role: 'research', exclusionReason: null },
      { key: 'PW-1503', role: 'support', exclusionReason: null },
      { key: 'PW-1504', role: 'excluded', exclusionReason: 'After release' },
    ] }) });
    await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 10, T26), hoursRow('PW-1500', 'PW-1503', KIM, 4, T26), hoursRow('PW-1500', 'PW-1504', BEN, 2, T26)]);
    return w;
  }

  it('gives each ticket of the epic with its role, hours and amounts', async () => {
    const w = await breakdownWorld();
    const b = await getBreakdown(w.d, w.finance(), { epic: 'PW-1500', fiscalYear: 2026 });
    expect(b.epic).toBe('PW-1500');
    expect(b.issues.map((i) => [i.key, i.role, i.hours, i.totalCents])).toEqual([
      ['PW-1502', 'research', 10, 100_000],
      ['PW-1503', 'support', 4, 20_000],
      ['PW-1504', 'excluded', 2, null],
    ]);
  });

  it('breakdown_hides_amounts_without_permission', async () => {
    const w = await breakdownWorld();
    const b = await getBreakdown(w.d, w.viewer(), { epic: 'PW-1500', fiscalYear: 2026 });
    expect(b.issues.map((i) => i.hours)).toEqual([10, 4, 2]);
    expect(b.issues.every((i) => i.totalCents === null && i.researchCents === null && i.supervisionCents === null && i.supportCents === null)).toBe(true);
  });

  it('an epic of a project the viewer cannot see is FORBIDDEN, and so is an unknown epic', async () => {
    const w = await breakdownWorld();
    expect(await codeOf(getBreakdown(w.d, w.finance({ projects: ['PW'] }), { epic: 'SEC-1', fiscalYear: 2026 }))).toBe('FORBIDDEN');
    expect(await codeOf(getBreakdown(w.d, w.finance(), { epic: 'PW-404', fiscalYear: 2026 }))).toBe('FORBIDDEN');
  });
});

// ---- Administration
describe('admin page', () => {
  async function adminWorld() {
    const w = world({ now: NOW });
    await w.settings({ fiscalYear: 2026, activeProjects: ['PW'] });
    await w.comp('PW-1500', { verdict: 'proof_on_file' });
    await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 10, T26), hoursRow('PW-1500', 'PW-1503', KIM, 2.5, T26)]);
    await w.rates([rate(BEN, 100), { person: 'sample:ben', name: 'Ben (sample)', hourlyCostCents: 9000, rateClass: 'research' }]);
    w.f.jira.projects = [{ key: 'PW', name: 'Dispatch', hasEpicType: true }, { key: 'SVC', name: 'Service desk', hasEpicType: false }];
    w.f.jira.setViewer({ projects: ['PW', 'SVC'] });
    return w;
  }

  it('getAdminView: settings, projects and one row per person who logged hours, with their rate', async () => {
    const w = await adminWorld();
    const v = await getAdminView(w.d, w.admin(), {});
    expect(v.settings.fiscalYear).toBe(2026);
    expect(v.projects).toEqual([{ key: 'PW', name: 'Dispatch' }, { key: 'SVC', name: 'Service desk' }]);
    expect(v.people).toEqual([
      { person: BEN, hours: 10, rate: rate(BEN, 100) },
      { person: KIM, hours: 2.5, rate: null },
    ]);
    expect(v.usage).toEqual({ today: 0, total: 0 });
  });

  it('non_admin_cannot_save_rates_or_seed (nor open the admin page, change settings or list projects)', async () => {
    const w = await adminWorld();
    const v = w.finance();
    await w.settings({ financeAccountIds: [FIN.key] });
    expect(await codeOf(getAdminView(w.d, v, {}))).toBe('FORBIDDEN');
    expect(await codeOf(saveRates(w.d, v, [rate(KIM, 50, 'support')]))).toBe('FORBIDDEN');
    expect(await codeOf(saveSettings(w.d, v, { fiscalYear: 2025 }))).toBe('FORBIDDEN');
    expect(await codeOf(listProjects(w.d, v, {}))).toBe('FORBIDDEN');
    expect(await codeOf(startSeed(w.d, v, { projectKey: 'PW' }))).toBe('FORBIDDEN');
    expect(w.f.queue.messages).toHaveLength(0);
    expect(await w.d.store.listRates()).toHaveLength(2);
    expect((await w.d.store.getSettings()).fiscalYear).toBe(2026);
  });

  it('saveRates accepts people who logged hours and takes their name from Jira', async () => {
    const w = await adminWorld();
    expect(await saveRates(w.d, w.admin(), [{ person: KIM.key, name: 'whatever', hourlyCostCents: 5000, rateClass: 'support' }])).toEqual({ ok: true });
    expect((await w.d.store.listRates()).find((r) => r.person === KIM.key)).toEqual(rate(KIM, 50, 'support'));
  });

  it('saveRates rejects unknown people, sample people and bad values, and saves nothing', async () => {
    const w = await adminWorld();
    const before = await w.d.store.listRates();
    const a = w.admin();
    expect(await codeOf(saveRates(w.d, a, [rate(KIM, 50), { person: 'acc-ghost', name: 'Ghost', hourlyCostCents: 100, rateClass: 'research' }]))).toBe('BAD_INPUT');
    expect(await saveRates(w.d, a, [{ person: 'sample:ben', name: 'Ben', hourlyCostCents: 1, rateClass: 'research' }]).catch((e: Error) => e))
      .toMatchObject({ code: 'BAD_INPUT', message: "Sample rates can't be changed." });
    expect(await codeOf(saveRates(w.d, a, [{ ...rate(KIM, 50), hourlyCostCents: -1 }]))).toBe('BAD_INPUT');
    expect(await codeOf(saveRates(w.d, a, [{ ...rate(KIM, 50), hourlyCostCents: 10.5 }]))).toBe('BAD_INPUT');
    expect(await codeOf(saveRates(w.d, a, [{ ...rate(KIM, 50), rateClass: 'boss' as never }]))).toBe('BAD_INPUT');
    expect(await codeOf(saveRates(w.d, a, 'nope' as never))).toBe('BAD_INPUT');
    expect(await w.d.store.listRates()).toEqual(before);
  });

  it('saveSettings keeps only known fields, trims and dedupes, and validates the fiscal year', async () => {
    const w = await adminWorld();
    expect(await saveSettings(w.d, w.admin(), { entityName: '  Acme Corp ', activeProjects: ['PW', 'PW', 'OPS'], extra: 1 } as never)).toEqual({ ok: true });
    expect(await w.d.store.getSettings()).toMatchObject({ entityName: 'Acme Corp', activeProjects: ['PW', 'OPS'], fiscalYear: 2026 });
    expect(Object.keys(await w.d.store.getSettings())).not.toContain('extra');
    expect(await codeOf(saveSettings(w.d, w.admin(), { fiscalYear: 26 }))).toBe('BAD_INPUT');
    expect(await codeOf(saveSettings(w.d, w.admin(), { activeProjects: 'PW' as never }))).toBe('BAD_INPUT');
    expect(await codeOf(saveSettings(w.d, w.admin(), { ein: 7 as never }))).toBe('BAD_INPUT');
  });

  it('listProjects gives the admin the projects and whether they have the Epic type', async () => {
    const w = await adminWorld();
    expect(await listProjects(w.d, w.admin(), {})).toEqual([{ key: 'PW', name: 'Dispatch', hasEpicType: true }, { key: 'SVC', name: 'Service desk', hasEpicType: false }]);
  });
});

// ---- review fixes

describe('review fixes in the views', () => {
  it('#7 freezeSha goes only to someone who can freeze, so a hidden project changing leaves the view the same', async () => {
    const w = await moneyWorld();
    expect((await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {})).freezeSha).toMatch(/^[0-9a-f]{64}$/);
    const pwOnly = w.finance({ projects: ['PW'] });
    const before = await getSectionGView(w.d, pwOnly, {});
    expect(before).toMatchObject({ canFreeze: false, freezeSha: null });
    await w.hours('SEC-1', [hoursRow('SEC-1', 'SEC-2', BEN, 9, T26)]);
    expect(await getSectionGView(w.d, pwOnly, {})).toEqual(before);
  });

  it('#23 an epic without tickets says so on its own panel', async () => {
    const w = await panelWorld({ key: 'PW-1500', id: '10000', epicKey: 'PW-1500' });
    w.f.jira.setEpic(epicSnapshot('PW-1500', []));
    expect(await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1500' })).toMatchObject({ state: 'not_evaluated', message: 'This epic has no tickets yet.' });
  });

  it('#26 routineQuote is only the first sentence of the first quote', async () => {
    const w = world({ now: NOW });
    await w.settings({ activeProjects: ['PW'] });
    await w.comp('PW-1700', { verdict: 'routine', latest: evaluation('routine', { evidence: [q('PW-1701', 'Followed their React quickstart. Call working in an afternoon.')] }) });
    seeTickets(w, ['PW-1701']);
    expect((await getLedgerView(w.d, w.viewer(), {})).components[0]!.routineQuote).toBe('Followed their React quickstart.');
  });

  it('#11 without permission for amounts, percentages are null and nothing is cut at 80% of wages', async () => {
    const w = await moneyWorld();
    const finance = await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {});
    expect(finance.table.aggregate).not.toBeNull();
    const v = await getSectionGView(w.d, w.viewer({ projects: ['PW', 'SEC'] }), {});
    expect(v.table.rows).toHaveLength(5);
    expect(v.table.aggregate).toBeNull();
    expect(v.table.rows.every((r) => r.cumulativePct === null)).toBe(true);
    expect(v.table.reportedPct).toBeNull();
    expect(v.table.missingRates).toEqual([]);
  });

  it('#21 an unconfirmed project with no hours still shows as pending, with 0 hours and no amount', async () => {
    const w = await moneyWorld();
    await w.comp('PW-1900', { verdict: 'proof_on_file', inputHash: 'h9', latest: evaluation('proof_on_file') });
    const v = await getSectionGView(w.d, w.finance({ projects: ['PW', 'SEC'] }), {});
    expect(v.pending.find((p) => p.epic === 'PW-1900')).toEqual({ epic: 'PW-1900', name: 'Epic PW-1900', kind: 'unconfirmed', why: 'Not confirmed', hours: 0, totalCents: null });
  });

  it('#22 the breakdown leaves an amount null when the table cannot compute it (person without rate)', async () => {
    const w = await moneyWorld();
    await w.comp('PW-1500', { verdict: 'proof_on_file', latest: evaluation('proof_on_file', { issues: [
      { key: 'PW-1502', role: 'research', exclusionReason: null }, { key: 'PW-1503', role: 'support', exclusionReason: null },
    ] }) });
    await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 10, T26), hoursRow('PW-1500', 'PW-1503', KIM, 4, T26)]);
    const b = await getBreakdown(w.d, w.finance(), { epic: 'PW-1500', fiscalYear: 2026 });
    expect(b.issues.map((i) => [i.key, i.hours, i.totalCents])).toEqual([['PW-1502', 10, 100_000], ['PW-1503', 4, null]]);
  });

  it('#9 the frozen table is shown only to someone who can see every project in it', async () => {
    const w = await moneyWorld();
    const all = w.finance({ projects: ['PW', 'SEC'] });
    const shown = await getSectionGView(w.d, all, { mode: 'real', fiscalYear: 2026 });
    await freezeYear(w.d, all, { mode: 'real', fiscalYear: 2026, freezeSha: shown.freezeSha! });
    await w.settings({ activeProjects: ['PW'] });
    expect((await getSectionGView(w.d, w.finance({ projects: ['PW'] }), {})).frozen).toBeNull();
    expect((await getSectionGView(w.d, all, {})).frozen).not.toBeNull();
  });
});
