// Access review (2026-12-09): each finding is reproduced here before fixing it.
import { describe, expect, it } from 'vitest';
import { getAdminView, getLedgerView, getPanelView, getSectionGView, saveRates } from '../../src/app/views';
import { storeChecks } from '../../src/selftest/storeChecks';
import type { Person } from '../../src/core/types';
import { BEN, KIM, T26, codeOf, evaluation, hoursRow, quote as q, rate, world } from './world';
import { epicSnapshot, issueSnap } from '../fakes';
import { comment } from './build';
import { APP_AUTHOR, DELETED } from '../../src/app/capture';

const NOW = '2026-06-01T10:00:00.000Z';

/** PW-1502 is visible; its stored epic has a name, a result, a reason and quotes that must not leak when they should not */
async function parentWorld(parent: { key: string; projectKey: string }) {
  const w = world({ now: NOW });
  await w.settings({ activeProjects: ['PW', 'SEC'] });
  w.brief({ epicKey: parent.key });
  w.f.jira.setBrief({ id: '90001', key: parent.key, epicKey: parent.key, projectKey: parent.projectKey, done: false, isSample: false, assignee: null, canComment: true });
  await w.comp(parent.key, {
    projectKey: parent.projectKey, name: 'Secret epic', verdict: 'proof_on_file',
    latest: evaluation('proof_on_file', { reason: 'Secret reason' }),
  });
  return w;
}

const leaks = (view: unknown): boolean => /Secret|Dispatchers|local search/.test(JSON.stringify(view));

describe('blocker: the panel authorizes the child and reads the parent', () => {
  it('a parent in a project the viewer cannot see gives nothing of the parent', async () => {
    const w = await parentWorld({ key: 'SEC-1', projectKey: 'SEC' });
    w.f.jira.setViewer({ projects: ['PW'] });
    const p = await getPanelView(w.d, w.viewer({ projects: ['PW'] }), { issueKey: 'PW-1502' });
    expect(p).toMatchObject({ state: 'no_epic', epic: null, verdict: null, reason: null, tests: [] });
    expect(leaks(p)).toBe(false);
  });

  it('a parent in another project is outside the epic even when the viewer sees both (same rule as the snapshot)', async () => {
    const w = await parentWorld({ key: 'SEC-1', projectKey: 'SEC' });
    const p = await getPanelView(w.d, w.viewer({ projects: ['PW', 'SEC'] }), { issueKey: 'PW-1502' });
    expect(p).toMatchObject({ state: 'no_epic', epic: null, verdict: null, tests: [] });
    expect(leaks(p)).toBe(false);
  });

  it('a parent in the same project that the viewer cannot see (security level) gives nothing of the parent', async () => {
    const w = await parentWorld({ key: 'PW-1500', projectKey: 'PW' });
    w.f.jira.hiddenFromUser.add('PW-1500');
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p).toMatchObject({ state: 'no_epic', epic: null, verdict: null, tests: [] });
    expect(leaks(p)).toBe(false);
  });

  it('a visible parent in the same project still shows its result', async () => {
    const w = await parentWorld({ key: 'PW-1500', projectKey: 'PW' });
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p).toMatchObject({ state: 'ready', epic: { key: 'PW-1500', name: 'Secret epic' }, verdict: 'proof_on_file' });
  });
});

describe('important: the admin screen exposes hours from inaccessible projects', () => {
  async function adminWorld() {
    const w = world({ now: NOW });
    await w.settings({ fiscalYear: 2026, activeProjects: ['PW', 'SEC'] });
    await w.comp('PW-1500', { verdict: 'proof_on_file' });
    await w.comp('SEC-1', { projectKey: 'SEC', verdict: 'proof_on_file' });
    await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 10, T26)]);
    // KIM logged hours only in SEC; BEN also has hours there
    await w.hours('SEC-1', [hoursRow('SEC-1', 'SEC-2', KIM, 7, T26), hoursRow('SEC-1', 'SEC-2', BEN, 4, T26)]);
    await w.rates([rate(BEN, 100), rate(KIM, 80)]);
    return w;
  }

  it('lists only people and hours from projects the admin can see, and no rate of someone else', async () => {
    const w = await adminWorld();
    const v = await getAdminView(w.d, w.admin({ projects: ['PW'] }), {});
    expect(v.people).toEqual([{ person: BEN, hours: 10, rate: rate(BEN, 100) }]);
  });

  it('an admin who sees both projects gets everyone', async () => {
    const w = await adminWorld();
    const v = await getAdminView(w.d, w.admin({ projects: ['PW', 'SEC'] }), {});
    expect(v.people).toEqual([{ person: BEN, hours: 14, rate: rate(BEN, 100) }, { person: KIM, hours: 7, rate: rate(KIM, 80) }]);
  });

  it('saveRates accepts only people with hours in projects the admin can see', async () => {
    const w = await adminWorld();
    expect(await codeOf(saveRates(w.d, w.admin({ projects: ['PW'] }), [rate(KIM, 1)]))).toBe('BAD_INPUT');
    expect((await w.d.store.listRates()).find((r) => r.person === KIM.key)).toEqual(rate(KIM, 80));
    expect(await saveRates(w.d, w.admin({ projects: ['PW', 'SEC'] }), [rate(KIM, 90)])).toEqual({ ok: true });
  });

  it('never lists the people and hours the store self-test writes (SELFTEST-* epics, selftest:* people)', async () => {
    const w = await adminWorld();
    for (const c of storeChecks) await c.run(w.f.store);
    // Worst case: a stored project with the SELFTEST key was left behind and the admin sees a Jira project with that key
    const ana: Person = { key: 'selftest:ana', name: 'Ana Selftest' };
    await w.comp('SELFTEST-42', { projectKey: 'SELFTEST', verdict: 'proof_on_file' });
    await w.hours('SELFTEST-42', [hoursRow('SELFTEST-42', 'SELFTEST-42-I1', ana, 3, T26)]);
    expect((await w.d.store.listHours(2026, 'real')).some((h) => h.person.key.startsWith('selftest:'))).toBe(true);
    const v = await getAdminView(w.d, w.admin({ projects: ['PW', 'SEC', 'SELFTEST'] }), {});
    expect(v.people.map((p) => p.person.key)).toEqual([BEN.key, KIM.key]);
    expect(await codeOf(saveRates(w.d, w.admin({ projects: ['PW', 'SEC', 'SELFTEST'] }), [rate(ana, 1)]))).toBe('BAD_INPUT');
  });
});

describe('blocker: cached evidence outlives Jira visibility', () => {
  /** PW tickets under PW-1500, visible to the viewer unless the test hides them */
  function tickets(w: ReturnType<typeof world>, keys: string[]) {
    for (const [k, key] of keys.entries()) {
      w.f.jira.setBrief({ id: `3000${k}`, key, epicKey: 'PW-1500', projectKey: 'PW', done: false, isSample: false, assignee: null, canComment: true });
    }
  }

  async function epicWorld() {
    const w = world({ now: NOW });
    await w.settings({ activeProjects: ['PW'] });
    w.brief();                                      // PW-1502, the open ticket
    w.f.jira.setBrief({ id: '10000', key: 'PW-1500', epicKey: 'PW-1500', projectKey: 'PW', done: false, isSample: false, assignee: null, canComment: true });
    tickets(w, ['PW-1501', 'PW-1503']);
    await w.comp('PW-1500', { name: 'Planner speed', verdict: 'proof_on_file', latest: evaluation('proof_on_file', { reason: 'Uses the restricted benchmark' }) });
    return w;
  }

  it('the panel of a public sibling leaves out the quote of a ticket that later became restricted, and the reason built on it', async () => {
    const w = await epicWorld();
    w.f.jira.hiddenFromUser.add('PW-1501');         // the "technological" quote is from PW-1501
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    const tech = p.tests.find((t) => t.key === 'technological')!;
    expect(tech).toMatchObject({ status: 'shown', quote: null, source: null, backedBy: null });
    expect(p.reason).toBeNull();
    expect(JSON.stringify(p)).not.toMatch(/local search moves|restricted benchmark/);
    // what is visible stays the same
    expect(p).toMatchObject({ state: 'ready', verdict: 'proof_on_file', epic: { key: 'PW-1500', name: 'Planner speed' } });
    expect(p.tests.find((t) => t.key === 'uncertainty')!.quote).toBe("We don't know yet if any local search can hit 2 min");
  });

  it('the panel keeps every quote and the reason when the viewer sees every cited ticket', async () => {
    const w = await epicWorld();
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.reason).toBe('Uses the restricted benchmark');
    expect(p.tests.every((t) => t.quote !== null)).toBe(true);
  });

  it('the Ledger leaves out rows, the routine quote and 49(f) draft quotes of a ticket the viewer no longer sees, and keeps them stored', async () => {
    const w = await epicWorld();
    await w.comp('PW-1700', { verdict: 'routine', latest: evaluation('routine', { evidence: [q('PW-1501', 'Followed the vendor quickstart.')] }) });
    await w.comp('PW-1500', { name: 'Planner speed', verdict: 'needs_answer',
      latest: evaluation('needs_answer', { infoSought: [q('PW-1501', 'Whether the secret solver'), q('PW-1502', 'can plan in 2 minutes')] }) });
    await w.row({ issue: 'PW-1502', kind: 'quote', text: 'public quote' });
    await w.row({ issue: 'PW-1501', kind: 'answer', text: 'restricted answer' });
    w.f.jira.hiddenFromUser.add('PW-1501');
    const v = await getLedgerView(w.d, w.viewer(), {});
    expect(v.latest.map((r) => r.text)).toEqual(['public quote']);
    const byEpic = Object.fromEntries(v.components.map((c) => [c.epic, c]));
    expect(byEpic['PW-1700']!.routineQuote).toBeNull();
    expect(byEpic['PW-1500']!.infoSought).toBe('can plan in 2 minutes');
    expect(JSON.stringify(v)).not.toMatch(/restricted answer|secret solver|vendor quickstart/);
    // the ledger is not touched: the row stays stored and the chain counts it
    expect(w.f.store.state.ledger.map((r) => r.text)).toContain('restricted answer');
    expect(v.chain).toEqual({ ok: true, rows: 2, brokenEpic: null });
  });

  it('the Ledger shows the ten newest rows the viewer can see, skipping hidden ones', async () => {
    const w = await epicWorld();
    for (let k = 0; k < 10; k++) await w.row({ issue: 'PW-1502', text: `r${k}` });
    for (let k = 0; k < 3; k++) await w.row({ issue: 'PW-1501', text: `hidden ${k}` });
    w.f.jira.hiddenFromUser.add('PW-1501');
    const v = await getLedgerView(w.d, w.viewer(), {});
    expect(v.latest.map((r) => r.text)).toEqual(['r9', 'r8', 'r7', 'r6', 'r5', 'r4', 'r3', 'r2', 'r1', 'r0']);
  });

  it('the Section G table leaves out 49(f) draft quotes and the routine reason built on a ticket the viewer no longer sees', async () => {
    const w = await epicWorld();
    await w.comp('PW-1500', { name: 'Planner speed', verdict: 'needs_answer',
      latest: evaluation('needs_answer', { infoSought: [q('PW-1501', 'Whether the secret solver'), q('PW-1502', 'can plan in 2 minutes')] }) });
    await w.comp('PW-1700', { name: 'Chat widget', verdict: 'routine',
      latest: evaluation('routine', { reason: 'Copied the secret vendor guide', evidence: [q('PW-1501', 'Followed the vendor quickstart.')] }) });
    await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 5, T26)]);
    await w.hours('PW-1700', [hoursRow('PW-1700', 'PW-1701', BEN, 2, T26)]);
    w.f.jira.hiddenFromUser.add('PW-1501');
    const g = await getSectionGView(w.d, w.viewer(), { mode: 'real', fiscalYear: 2026 });
    expect(g.table.rows.map((r) => [r.epic, r.infoSought])).toEqual([['PW-1500', 'can plan in 2 minutes']]);
    expect(g.table.notClaimed.map((n) => [n.epic, n.reason])).toEqual([['PW-1700', 'Routine']]);
    expect(JSON.stringify(g)).not.toMatch(/secret/);
  });

  it('the Section G table keeps the routine reason when the viewer sees every cited ticket', async () => {
    const w = await epicWorld();
    await w.comp('PW-1700', { name: 'Chat widget', verdict: 'routine',
      latest: evaluation('routine', { reason: 'Followed a vendor guide', evidence: [q('PW-1501', 'Followed the vendor quickstart.')] }) });
    await w.hours('PW-1700', [hoursRow('PW-1700', 'PW-1701', BEN, 2, T26)]);
    const g = await getSectionGView(w.d, w.viewer(), { mode: 'real', fiscalYear: 2026 });
    expect(g.table.notClaimed.find((n) => n.epic === 'PW-1700')?.reason).toBe('Followed a vendor guide');
  });

  /** Each call to jira.visibleIssues, with the keys it asked for */
  function spyVisible(w: ReturnType<typeof world>): string[][] {
    const calls: string[][] = [];
    const real = w.f.jira.visibleIssues.bind(w.f.jira);
    w.f.jira.visibleIssues = (keys) => { calls.push([...keys].sort()); return real(keys); };
    return calls;
  }

  it('the panel asks Jira once, in one batch, never again about the open ticket or the epic, nor about other projects', async () => {
    const w = await epicWorld();
    await w.comp('PW-1500', { name: 'Planner speed', verdict: 'proof_on_file',
      latest: evaluation('proof_on_file', { infoSought: [q('SEC-9', 'Other project'), q('PW-1501', 'again PW-1501')],
        issues: [{ key: 'PW-1502', role: 'research', exclusionReason: null }, { key: 'PW-1503', role: 'support', exclusionReason: null }] }) });
    const calls = spyVisible(w);
    const asked: string[] = [];
    const real = w.f.jira.getIssueBrief.bind(w.f.jira);
    w.f.jira.getIssueBrief = (key, as) => { asked.push(`${key}:${as}`); return real(key, as); };
    await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(asked.sort()).toEqual(['PW-1500:user', 'PW-1502:user']);
    expect(calls).toEqual([['PW-1501', 'PW-1503']]);
  });

  it('the reason also needs every ticket the model read, not only the cited ones', async () => {
    const w = await epicWorld();
    await w.comp('PW-1500', { name: 'Planner speed', verdict: 'proof_on_file',
      latest: evaluation('proof_on_file', { reason: 'Based on the secret design doc',
        issues: [{ key: 'PW-1502', role: 'research', exclusionReason: null }, { key: 'PW-1503', role: 'excluded', exclusionReason: 'x' }] }) });
    w.f.jira.hiddenFromUser.add('PW-1503');          // never quoted, but the model read it
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.reason).toBeNull();
    expect(p.tests.every((t) => t.quote !== null)).toBe(true);
  });

  it('if Jira cannot say what the viewer sees, the views still answer and show no quote from another ticket', async () => {
    const w = await epicWorld();
    await w.row({ issue: 'PW-1501', text: 'sibling row' });
    w.f.jira.faults.fail('visibleIssues', { times: 5 });
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p).toMatchObject({ state: 'ready', verdict: 'proof_on_file', reason: null });
    // only the quotes from the open ticket and the epic remain, both already checked
    expect(p.tests.map((t) => t.quote === null)).toEqual([false, true, false, false]);
    const v = await getLedgerView(w.d, w.viewer(), {});
    expect(v.latest).toEqual([]);
  });

  it('the Ledger page asks Jira once for everything it shows', async () => {
    const w = await epicWorld();
    await w.comp('PW-1700', { verdict: 'routine', latest: evaluation('routine', { evidence: [q('PW-1701', 'Followed the vendor quickstart.')] }) });
    for (let k = 0; k < 3; k++) await w.row({ issue: 'PW-1502', text: `r${k}` });
    await w.row({ issue: 'PW-1501', text: 'sibling' });
    const calls = spyVisible(w);
    await getLedgerView(w.d, w.viewer(), {});
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(['PW-1501', 'PW-1502', 'PW-1701']);
  });
});

describe('a comment restricted to a group or role after capture, on a ticket still visible', () => {
  /** PW-1502 (open) and PW-1501 with real comments in Jira; the viewer sees both tickets */
  async function commentWorld() {
    const w = world({ now: NOW });
    await w.settings({ activeProjects: ['PW'] });
    w.f.jira.setEpic(epicSnapshot('PW-1500', [
      issueSnap('PW-1501', { comments: [comment('c11', 'sibling public', '2026-05-01T10:00:00.000Z')] }),
      issueSnap('PW-1503'),
      issueSnap('PW-1502', { comments: [comment('c21', 'public', '2026-05-01T10:00:00.000Z'), comment('c22', 'later restricted', '2026-05-02T10:00:00.000Z')] }),
    ]));
    await w.comp('PW-1500', { name: 'Planner speed', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    await w.row({ issue: 'PW-1502', kind: 'quote', text: 'summary row', sourceId: 'issue:10002:summary' });
    await w.row({ issue: 'PW-1502', kind: 'quote', text: 'public quote', sourceId: 'comment:c21@2026-05-01T10:00:00.000Z' });
    await w.row({ issue: 'PW-1502', kind: 'answer', text: 'restricted answer', sourceId: 'comment:c22@2026-05-02T10:00:00.000Z' });
    await w.row({ issue: 'PW-1501', kind: 'quote', text: 'sibling quote', sourceId: 'comment:c11@2026-05-01T10:00:00.000Z' });
    w.f.jira.restrictedComments.add('c22');
    return w;
  }
  /** Each call to jira.visibleComments, with its ticket */
  function spyComments(w: ReturnType<typeof world>): string[] {
    const calls: string[] = [];
    const real = w.f.jira.visibleComments.bind(w.f.jira);
    w.f.jira.visibleComments = (key) => { calls.push(key); return real(key); };
    return calls;
  }

  it('the panel ledger list leaves out the row of the restricted comment, keeps the rest, and the row stays stored', async () => {
    const w = await commentWorld();
    const calls = spyComments(w);
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.ledger.map((r) => r.text)).toEqual(['public quote', 'summary row']);
    expect(JSON.stringify(p)).not.toMatch(/restricted answer/);
    expect(calls).toEqual(['PW-1502']);
    expect(w.f.store.state.ledger.map((r) => r.text)).toContain('restricted answer');
  });

  it('the Ledger page leaves out the row of the restricted comment and keeps the chain count', async () => {
    const w = await commentWorld();
    const calls = spyComments(w);
    const v = await getLedgerView(w.d, w.viewer(), {});
    expect(v.latest.map((r) => r.text)).toEqual(['sibling quote', 'public quote', 'summary row']);
    expect(JSON.stringify(v)).not.toMatch(/restricted answer/);
    expect(calls.sort()).toEqual(['PW-1501', 'PW-1502']);
    expect(v.chain).toEqual({ ok: true, rows: 4, brokenEpic: null });
  });

  it('the Ledger page asks only about tickets with comment rows among the ten it shows', async () => {
    const w = await commentWorld();
    for (let k = 0; k < 10; k++) await w.row({ issue: 'PW-1503', text: `field ${k}` });
    const calls = spyComments(w);
    const v = await getLedgerView(w.d, w.viewer(), {});
    expect(v.latest.map((r) => r.text)).toEqual(['field 9', 'field 8', 'field 7', 'field 6', 'field 5', 'field 4', 'field 3', 'field 2', 'field 1', 'field 0']);
    expect(calls).toEqual([]);
  });

  it('fails closed: if Jira cannot list the comments, comment rows are hidden and the others still show', async () => {
    const w = await commentWorld();
    w.f.jira.faults.fail('visibleComments', { times: 5 });
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.ledger.map((r) => r.text)).toEqual(['summary row']);
    const v = await getLedgerView(w.d, w.viewer(), {});
    expect(v.latest.map((r) => r.text)).toEqual(['summary row']);
  });

  it('the deletion marker the capture writes (fixed app text, comment:<id>@deleted) still shows; the deleted answer does not', async () => {
    const w = await commentWorld();
    const gone = await w.row({ issue: 'PW-1502', kind: 'answer', text: 'answer later deleted', sourceId: 'comment:c99@2026-05-03T10:00:00.000Z' });
    await w.row({ issue: 'PW-1502', kind: 'answer', text: DELETED, author: APP_AUTHOR, jiraDate: null, sourceId: 'comment:c99@deleted', supersedes: gone.id });
    const p = await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502' });
    expect(p.ledger.map((r) => r.text)).toEqual([DELETED, 'public quote', 'summary row']);
  });

  it('the status lozenge (lozengeOnly) never asks Jira for comments', async () => {
    const w = await commentWorld();
    const calls = spyComments(w);
    await getPanelView(w.d, w.viewer(), { issueKey: 'PW-1502', lozengeOnly: true });
    expect(calls).toEqual([]);
  });
});
