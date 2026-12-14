import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueStatus } from '../../src/entry/status';
import { ANA, evaluation } from '../app/world';
import { EPIC, planner } from '../app/scenario';
import { edgeWorld } from './support';

afterEach(() => { vi.restoreAllMocks(); });

const ENGINEER = { person: ANA, isAdmin: false, projects: ['PW'] };
// What Jira passes to the dynamicProperties function of jira:issueContext (jira-issue-context docs, 2026-12-08)
const payload = (key: string) => ({ cloudId: 'c', extension: { type: 'jira:issueContext', issue: { id: `id-${key}`, key, type: 'Story', typeId: '1' }, project: { id: '1', key: 'PW', type: 'software' } } });
const context = (accountId?: string) => (accountId ? { principal: { accountId } } : {});

async function statusWorld() {
  const { w, edge } = edgeWorld(ENGINEER);
  w.f.jira.setEpic(planner());
  await w.settings({ activeProjects: ['PW'] });
  return { w, edge };
}

describe('issueStatus: the lozenge next to the label of the ticket block, while it is closed', () => {
  it('shows the result of the epic with the same words and colour as the block', async () => {
    const t = await statusWorld();
    await t.w.comp(EPIC, { verdict: 'proof_on_file', state: 'idle' });
    expect(await issueStatus(t.edge, payload('PW-1502'), context(ANA.key))).toEqual({ status: { type: 'lozenge', value: { label: 'Proof on file', type: 'success' } } });
  });

  it('says Not evaluated when the epic has no result yet', async () => {
    const t = await statusWorld();
    expect(await issueStatus(t.edge, payload('PW-1502'), context(ANA.key))).toEqual({ status: { type: 'lozenge', value: { label: 'Not evaluated', type: 'new' } } });
  });

  it('shows nothing for a ticket outside an active project', async () => {
    const t = await statusWorld();
    await t.w.settings({ activeProjects: [] });
    expect(await issueStatus(t.edge, payload('PW-1502'), context(ANA.key))).toEqual({});
  });

  it('shows nothing, and never throws, without a session, for a ticket the person cannot see, or with a broken payload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = await statusWorld();
    await t.w.comp(EPIC, { verdict: 'proof_on_file', state: 'idle' });
    expect(await issueStatus(t.edge, payload('PW-1502'), context())).toEqual({});
    t.w.f.jira.hiddenFromUser.add('PW-1502');
    expect(await issueStatus(t.edge, payload('PW-1502'), context(ANA.key))).toEqual({});
    expect(await issueStatus(t.edge, {}, context(ANA.key))).toEqual({});
    expect(await issueStatus({ deps: () => { throw new Error('x'); }, notReady: () => false }, payload('PW-1502'), context(ANA.key))).toEqual({});
  });

  it('asks Jira only about the ticket and its epic: the lozenge never needs the cited tickets', async () => {
    const t = await statusWorld();
    await t.w.comp(EPIC, { verdict: 'proof_on_file', state: 'idle', latest: evaluation('proof_on_file') });
    const asked: string[] = [];
    const real = t.w.f.jira.getIssueBrief.bind(t.w.f.jira);
    t.w.f.jira.getIssueBrief = (key, as) => { asked.push(key); return real(key, as); };
    expect(await issueStatus(t.edge, payload('PW-1502'), context(ANA.key))).toEqual({ status: { type: 'lozenge', value: { label: 'Proof on file', type: 'success' } } });
    expect(asked.sort()).toEqual([EPIC, 'PW-1502']);
    expect(t.w.f.jira.faults.calls).not.toContain('visibleIssues');
  });
});
