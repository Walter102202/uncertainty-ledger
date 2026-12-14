// What the Rovo agent reports: the proof status of a ticket's epic and the
// open questions of the person asking. Against the doubles: access is checked by reading the ticket as that person.
import { describe, expect, it } from 'vitest';
import { ProofStatusError, PROOF_MSG, getProofStatus, listOpenQuestions } from '../../src/app/proofStatus';
import { epicSnapshot, issueSnap } from '../fakes';
import { EPIC, planner } from './scenario';
import { ANA, BEN, evaluation, world } from './world';

/** Ana sees the PW project, active in the app, with the case 08 epic (PW-1500 and its children PW-1501 to PW-1505) */
async function proofWorld() {
  const w = world();
  const v = w.viewer();
  w.f.jira.setViewer(v);
  w.f.jira.setEpic(planner());
  await w.settings({ activeProjects: ['PW'] });
  return { w, v };
}

async function problemOf(p: Promise<unknown>): Promise<string | null> {
  try { await p; return null; } catch (e) { return e instanceof ProofStatusError ? e.code : `not a ProofStatusError: ${String(e)}`; }
}

describe('getProofStatus: the proof status of the epic of a ticket, for the person who asks', () => {
  it('a child ticket returns the status of its epic: verdict, the four tests with ticket and date, records and open questions', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'needs_answer', latest: evaluation('needs_answer') });
    await w.row({ epic: EPIC, issue: 'PW-1501' });
    await w.row({ epic: EPIC, issue: 'PW-1502' });
    await w.row({ epic: 'PW-1600', issue: 'PW-1601' });
    w.f.clock.advance({ minutes: 1 });
    await w.question({ text: 'In PW-1502: which approaches did you compare?' });
    w.f.clock.advance({ minutes: 1 });
    await w.question({ issue: 'PW-1501', text: 'In PW-1501: what did you not know yet?', askedOf: ANA });
    await w.question({ text: 'Closed one', status: 'closed', outcome: 'resolved' });

    const s = await getProofStatus(w.d, v, 'PW-1502');

    expect(s).toEqual({
      epic: EPIC, name: 'Route planner core', verdict: 'needs_answer',
      tests: [
        { label: 'Permitted purpose', status: 'shown', issue: 'PW-1500', date: '2026-04-06T10:00:00.000Z' },
        { label: 'Technological in nature', status: 'shown', issue: 'PW-1501', date: '2026-04-09T10:00:00.000Z' },
        { label: 'Technical uncertainty', status: 'missing', issue: null, date: null },
        { label: 'Process of experimentation', status: 'missing', issue: null, date: null },
      ],
      records: 2,
      openQuestions: ['In PW-1502: which approaches did you compare?', 'In PW-1501: what did you not know yet?'],
    });
  });

  it('the epic itself returns the same status', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    const s = await getProofStatus(w.d, v, EPIC);
    expect(s).toMatchObject({ epic: EPIC, verdict: 'proof_on_file' });
    expect('tests' in s && s.tests.every((t) => t.status === 'shown')).toBe(true);
  });

  it('an epic not evaluated yet gives verdict null, no tests and no records', async () => {
    const { w, v } = await proofWorld();
    expect(await getProofStatus(w.d, v, 'PW-1503')).toEqual({ epic: EPIC, name: EPIC, verdict: null, tests: [], records: 0, openQuestions: [] });
    await w.comp(EPIC, { name: 'Route planner core', state: 'queued' });
    expect(await getProofStatus(w.d, v, 'PW-1503')).toEqual({ epic: EPIC, name: 'Route planner core', verdict: null, tests: [], records: 0, openQuestions: [] });
  });

  it('a ticket the person cannot see gives notFound, with nothing of what the app keeps', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    w.f.jira.hiddenFromUser.add('PW-1502');
    expect(await getProofStatus(w.d, v, 'PW-1502')).toEqual({ notFound: true });
  });

  it('a ticket in a project the person cannot browse, or one that does not exist, gives notFound', async () => {
    const { w } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    const outsider = w.viewer({ person: BEN, projects: [] });
    w.f.jira.setViewer(outsider);
    expect(await getProofStatus(w.d, outsider, 'PW-1502')).toEqual({ notFound: true });
    expect(await getProofStatus(w.d, outsider, 'PW-9999')).toEqual({ notFound: true });
  });

  it('checks access by reading the ticket as the person (user), never as the app', async () => {
    const { w, v } = await proofWorld();
    const asked: ('user' | 'app')[] = [];
    const read = w.f.jira.getIssueBrief.bind(w.f.jira);
    w.f.jira.getIssueBrief = (key, as) => { asked.push(as); return read(key, as); };
    await getProofStatus(w.d, v, 'PW-1502');
    expect(asked).toEqual(['user', 'user']); // the ticket and its epic
  });

  it('if Jira does not answer the access check, it does not answer with what is stored', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    w.f.jira.faults.fail('getIssueBrief');
    expect(await problemOf(getProofStatus(w.d, v, 'PW-1502'))).toBe('ACCESS_UNKNOWN');
    w.f.jira.faults.fail('getIssueBrief');
    await expect(getProofStatus(w.d, v, 'PW-1502')).rejects.toThrow(PROOF_MSG.accessUnknown);
  });

  it('a ticket outside any epic says so instead of a status', async () => {
    const { w, v } = await proofWorld();
    w.f.jira.moveIssue('PW-1504', null);
    expect(await problemOf(getProofStatus(w.d, v, 'PW-1504'))).toBe('NO_EPIC');
  });

  it('a real ticket in a project where the app is not active gives no stored data', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    await w.settings({ activeProjects: [] });
    expect(await problemOf(getProofStatus(w.d, v, 'PW-1502'))).toBe('INACTIVE_PROJECT');
  });

  it('sample tickets answer even when no project is active', async () => {
    const { w, v } = await proofWorld();
    w.f.jira.setEpic(epicSnapshot('PW-2000', [issueSnap('PW-2001')], { isSample: true }));
    await w.comp('PW-2000', { name: 'Sample planner', isSample: true, verdict: 'needs_answer', latest: evaluation('needs_answer') });
    await w.settings({ activeProjects: [] });
    expect(await getProofStatus(w.d, v, 'PW-2001')).toMatchObject({ epic: 'PW-2000', name: 'Sample planner', verdict: 'needs_answer' });
  });

  it('open questions on tickets of a project the person cannot browse are left out', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'needs_answer', latest: evaluation('needs_answer') });
    await w.question({ text: 'Visible question' });
    await w.question({ issue: 'SEC-7', text: 'Question on a ticket in a project Ana cannot browse' });
    expect(await getProofStatus(w.d, v, 'PW-1502')).toMatchObject({ openQuestions: ['Visible question'] });
  });
});

describe('listOpenQuestions: the questions the app asked the person who asks, still open, on tickets they can see', () => {
  it('never returns questions asked to someone else or to nobody', async () => {
    const { w, v } = await proofWorld();
    await w.question({ issue: 'PW-1501', text: 'For Ana', askedOf: ANA });
    await w.question({ issue: 'PW-1502', text: 'For Ben', askedOf: BEN });
    await w.question({ issue: 'PW-1503', text: 'For nobody', askedOf: null });
    expect(await listOpenQuestions(w.d, v)).toEqual([{ issue: 'PW-1501', question: 'For Ana', askedAt: w.f.clock.now() }]);
    const ben = w.viewer({ person: BEN });
    w.f.jira.setViewer(ben);
    expect((await listOpenQuestions(w.d, ben)).map((q) => q.question)).toEqual(['For Ben']);
  });

  it('only open questions, oldest first', async () => {
    const { w, v } = await proofWorld();
    await w.question({ issue: 'PW-1502', text: 'Older', askedOf: ANA });
    w.f.clock.advance({ minutes: 5 });
    await w.question({ issue: 'PW-1501', text: 'Newer', askedOf: ANA });
    await w.question({ issue: 'PW-1503', text: 'Answered, waiting for evaluation', askedOf: ANA, status: 'answered' });
    await w.question({ issue: 'PW-1503', text: 'Closed', askedOf: ANA, status: 'closed', outcome: 'resolved' });
    expect((await listOpenQuestions(w.d, v)).map((q) => q.question)).toEqual(['Older', 'Newer']);
  });

  it('leaves out questions on tickets the person can no longer see, and on real tickets of inactive projects', async () => {
    const { w, v } = await proofWorld();
    await w.question({ issue: 'PW-1501', text: 'Visible', askedOf: ANA });
    await w.question({ issue: 'PW-1502', text: 'Now hidden', askedOf: ANA });
    await w.question({ issue: 'PW-9999', text: 'Ticket deleted', askedOf: ANA });
    w.f.jira.hiddenFromUser.add('PW-1502');
    expect((await listOpenQuestions(w.d, v)).map((q) => q.question)).toEqual(['Visible']);
    await w.settings({ activeProjects: [] });
    expect(await listOpenQuestions(w.d, v)).toEqual([]);
  });

  it('reads each ticket once, as the person', async () => {
    const { w, v } = await proofWorld();
    await w.question({ issue: 'PW-1502', text: 'One', askedOf: ANA });
    await w.question({ issue: 'PW-1502', text: 'Two', askedOf: ANA });
    const asked: string[] = [];
    const read = w.f.jira.getIssueBrief.bind(w.f.jira);
    w.f.jira.getIssueBrief = (key, as) => { asked.push(`${key}:${as}`); return read(key, as); };
    expect((await listOpenQuestions(w.d, v)).map((q) => q.question)).toEqual(['One', 'Two']);
    expect(asked).toEqual(['PW-1502:user']);
  });

  it('if Jira does not answer the access check, it returns nothing stored', async () => {
    const { w, v } = await proofWorld();
    await w.question({ issue: 'PW-1501', text: 'For Ana', askedOf: ANA });
    w.f.jira.faults.fail('getIssueBrief');
    expect(await problemOf(listOpenQuestions(w.d, v))).toBe('ACCESS_UNKNOWN');
  });

  it('with no questions it returns an empty list without reading Jira', async () => {
    const { w, v } = await proofWorld();
    expect(await listOpenQuestions(w.d, v)).toEqual([]);
    expect(w.f.jira.faults.calls).not.toContain('getIssueBrief');
  });
});

describe('security review 2026-12-09: the agent authorizes the ticket and reads the epic, with the same rule as the panel', () => {
  /** PW-1502 is visible; its stored parent has a name, a result and questions that must not leak when they should not */
  async function parentWorld(parent: { key: string; projectKey: string }) {
    const w = world();
    await w.settings({ activeProjects: ['PW', 'SEC'] });
    w.brief({ epicKey: parent.key });
    w.f.jira.setBrief({ id: '90001', key: parent.key, epicKey: parent.key, projectKey: parent.projectKey, done: false, isSample: false, assignee: null, canComment: true });
    await w.comp(parent.key, { projectKey: parent.projectKey, name: 'Secret epic', verdict: 'proof_on_file', latest: evaluation('proof_on_file') });
    await w.question({ epic: parent.key, issue: 'PW-1502', text: 'Secret question' });
    return w;
  }

  it('a parent in a project the person cannot see gives no status of it', async () => {
    const w = await parentWorld({ key: 'SEC-1', projectKey: 'SEC' });
    const v = w.viewer({ projects: ['PW'] });
    w.f.jira.setViewer(v);
    expect(await problemOf(getProofStatus(w.d, v, 'PW-1502'))).toBe('NO_EPIC');
  });

  it('a parent in another project is outside the epic even when the person sees both', async () => {
    const w = await parentWorld({ key: 'SEC-1', projectKey: 'SEC' });
    const v = w.viewer({ projects: ['PW', 'SEC'] });
    w.f.jira.setViewer(v);
    expect(await problemOf(getProofStatus(w.d, v, 'PW-1502'))).toBe('NO_EPIC');
  });

  it('a parent in the same project that the person cannot see (security level) gives no status of it', async () => {
    const w = await parentWorld({ key: 'PW-1500', projectKey: 'PW' });
    w.f.jira.hiddenFromUser.add('PW-1500');
    expect(await problemOf(getProofStatus(w.d, w.viewer(), 'PW-1502'))).toBe('NO_EPIC');
  });

  it('leaves out the ticket and date of a test cited from a ticket the person no longer sees, and questions on such tickets', async () => {
    const { w, v } = await proofWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: 'needs_answer', latest: evaluation('needs_answer') });
    await w.question({ issue: 'PW-1501', text: 'In PW-1501: what did you not know yet?' });
    await w.question({ issue: 'PW-1502', text: 'In PW-1502: which approaches did you compare?' });
    w.f.jira.hiddenFromUser.add('PW-1501');

    const s = await getProofStatus(w.d, v, 'PW-1502');

    expect(s).toMatchObject({
      tests: [
        { label: 'Permitted purpose', status: 'shown', issue: 'PW-1500' },
        { label: 'Technological in nature', status: 'shown', issue: null, date: null },
        { label: 'Technical uncertainty', status: 'missing' },
        { label: 'Process of experimentation', status: 'missing' },
      ],
      openQuestions: ['In PW-1502: which approaches did you compare?'],
    });
    expect(JSON.stringify(s)).not.toContain('PW-1501');
  });
});
