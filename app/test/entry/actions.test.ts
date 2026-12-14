// The two Rovo agent actions, with the payload and context shape seen on the demo site
// (2026-12-09): the ticket named in payload.issueKey, the open one in payload.context.jira.issueKey and the person asking in
// context.principal.accountId.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTION_MSG, readActionInput, runGetProofStatus, runListOpenQuestions } from '../../src/entry/actions';
import { PROOF_MSG } from '../../src/app/proofStatus';
import { SETTING_UP_TEXT } from '../../src/entry/errors';
import { EPIC, planner } from '../app/scenario';
import { ANA, BEN, evaluation } from '../app/world';
import { edgeWorld } from './support';

afterEach(() => { vi.restoreAllMocks(); });

const ENGINEER = { person: ANA, isAdmin: false, projects: ['PW'] };

/** What Forge passes to an action function (seen on the demo site): payload with the inputs and the chat context; context with principal */
const payload = (o: { named?: string; open?: string; accountId?: string } = {}) => ({
  ...(o.named !== undefined ? { issueKey: o.named } : {}),
  orgId: 'org-1',
  context: {
    cloudId: 'site-1', moduleKey: 'ul-agent', agentId: 'agent-1', accountId: o.accountId ?? ANA.key,
    ...(o.open ? { jira: { url: `https://x.atlassian.net/browse/${o.open}`, resourceType: 'issue', issueKey: o.open, issueId: '66405', projectKey: 'PW' } } : {}),
  },
});
const context = (accountId?: string) => ({
  ...(accountId ? { principal: { accountId } } : {}), installContext: 'ari:cloud:jira::site/site-1', workspaceId: 'w',
});

async function actionWorld() {
  const t = edgeWorld(ENGINEER);
  t.w.f.jira.setEpic(planner());
  await t.w.settings({ activeProjects: ['PW'] });
  await t.w.comp(EPIC, { name: 'Route planner core', verdict: 'needs_answer', latest: evaluation('needs_answer') });
  return t;
}

describe('readActionInput: who asks and which ticket', () => {
  it('the ticket the person names wins over the one open in the chat', () => {
    expect(readActionInput(payload({ named: 'PW-1502', open: 'PW-1501' }), context(ANA.key))).toEqual({ accountId: ANA.key, issueKey: 'PW-1502' });
  });

  it('without a named ticket, it uses the one open in the chat', () => {
    expect(readActionInput(payload({ open: 'PW-1501' }), context(ANA.key)).issueKey).toBe('PW-1501');
    expect(readActionInput(payload({ named: '  ', open: 'PW-1501' }), context(ANA.key)).issueKey).toBe('PW-1501');
  });

  it('a lowercase key or one with spaces around is normalised; no ticket at all gives null', () => {
    expect(readActionInput(payload({ named: ' pw-1502 ' }), context(ANA.key)).issueKey).toBe('PW-1502');
    expect(readActionInput(payload(), context(ANA.key)).issueKey).toBeNull();
    expect(readActionInput(undefined, undefined)).toEqual({ accountId: null, issueKey: null });
  });

  it('who asks comes only from context.principal.accountId, never from the inputs or the chat context', () => {
    expect(readActionInput({ ...payload({ accountId: BEN.key }), accountId: BEN.key }, context(ANA.key)).accountId).toBe(ANA.key);
    expect(readActionInput({ ...payload({ accountId: BEN.key }), accountId: BEN.key }, context()).accountId).toBeNull();
  });
});

describe('get-proof-status action', () => {
  it('answers with the status of the epic of the named ticket, with the app labels', async () => {
    const { edge } = await actionWorld();
    const out = await runGetProofStatus(edge, payload({ named: 'PW-1502', open: 'PW-1501' }), context(ANA.key));
    expect(out).toMatchObject({ ticket: 'PW-1502', epic: EPIC, name: 'Route planner core', verdict: 'needs_answer', result: 'Needs an answer', records: 0 });
    expect(out).toHaveProperty('tests');
  });

  it('an epic not evaluated yet says so with the app label', async () => {
    const { w, edge } = await actionWorld();
    await w.comp(EPIC, { name: 'Route planner core', verdict: null, latest: null });
    expect(await runGetProofStatus(edge, payload({ open: 'PW-1503' }), context(ANA.key))).toMatchObject({ verdict: null, result: 'Not evaluated yet' });
  });

  it('a ticket the person cannot see answers the same as one that does not exist', async () => {
    const { w, edge } = await actionWorld();
    w.f.jira.hiddenFromUser.add('PW-1502');
    const hidden = await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context(ANA.key));
    const missing = await runGetProofStatus(edge, payload({ named: 'PW-9999' }), context(ANA.key));
    expect(hidden).toEqual({ ticket: 'PW-1502', message: ACTION_MSG.notFound('PW-1502') });
    expect(missing).toEqual({ ticket: 'PW-9999', message: ACTION_MSG.notFound('PW-9999') });
  });

  it('without a session it cannot check access and gives nothing stored', async () => {
    const { edge } = await actionWorld();
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context())).toEqual({ message: PROOF_MSG.accessUnknown });
  });

  it('when the session belongs to someone else than the asker, it cannot check access', async () => {
    const { edge } = await actionWorld();
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context(BEN.key))).toEqual({ message: PROOF_MSG.accessUnknown });
  });

  it('when Jira does not answer as the person, it cannot check access', async () => {
    const { w, edge } = await actionWorld();
    w.f.jira.faults.fail('viewer');
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context(ANA.key))).toEqual({ message: PROOF_MSG.accessUnknown });
    w.f.jira.faults.fail('getIssueBrief');
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context(ANA.key))).toEqual({ message: PROOF_MSG.accessUnknown });
  });

  it('asks for a ticket when there is none named or open, or the key is not a Jira key', async () => {
    const { edge } = await actionWorld();
    expect(await runGetProofStatus(edge, payload(), context(ANA.key))).toEqual({ message: ACTION_MSG.noTicket });
    expect(await runGetProofStatus(edge, payload({ named: 'the planner one' }), context(ANA.key))).toEqual({ message: ACTION_MSG.noTicket });
  });

  it('a ticket outside an epic or in an inactive project answers with the fixed text', async () => {
    const { w, edge } = await actionWorld();
    w.f.jira.moveIssue('PW-1504', null);
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1504' }), context(ANA.key))).toEqual({ ticket: 'PW-1504', message: PROOF_MSG.noEpic });
    await w.settings({ activeProjects: [] });
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context(ANA.key))).toEqual({ ticket: 'PW-1502', message: PROOF_MSG.inactiveProject });
  });

  it('never throws: a database still setting up and any other failure give a fixed text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { w, edge } = await actionWorld();
    w.f.store.faults.fail('getSettings');
    expect(await runGetProofStatus({ ...edge, notReady: () => true }, payload({ named: 'PW-1502' }), context(ANA.key))).toEqual({ message: SETTING_UP_TEXT });
    w.f.store.faults.fail('getSettings');
    expect(await runGetProofStatus(edge, payload({ named: 'PW-1502' }), context(ANA.key))).toEqual({ message: ACTION_MSG.internal });
    expect(await runGetProofStatus({ deps: () => { throw new Error('x'); }, notReady: () => false }, payload({ named: 'PW-1502' }), context(ANA.key)))
      .toEqual({ message: ACTION_MSG.internal });
  });
});

describe('list-open-questions action', () => {
  it('lists the open questions asked to the person who asks, never to others', async () => {
    const { w, edge } = await actionWorld();
    await w.question({ issue: 'PW-1501', text: 'For Ana', askedOf: ANA });
    await w.question({ issue: 'PW-1502', text: 'For Ben', askedOf: BEN });
    expect(await runListOpenQuestions(edge, payload({ open: 'PW-1502' }), context(ANA.key)))
      .toEqual({ questions: [{ ticket: 'PW-1501', question: 'For Ana', askedAt: w.f.clock.now() }] });
  });

  it('with no open questions it says so', async () => {
    const { edge } = await actionWorld();
    expect(await runListOpenQuestions(edge, payload(), context(ANA.key))).toEqual({ questions: [], message: ACTION_MSG.noQuestions });
  });

  it('without a session, or when Jira does not answer, it gives nothing stored', async () => {
    const { w, edge } = await actionWorld();
    await w.question({ issue: 'PW-1501', text: 'For Ana', askedOf: ANA });
    expect(await runListOpenQuestions(edge, payload(), context())).toEqual({ message: PROOF_MSG.accessUnknownList });
    w.f.jira.faults.fail('getIssueBrief');
    expect(await runListOpenQuestions(edge, payload(), context(ANA.key))).toEqual({ message: PROOF_MSG.accessUnknownList });
  });
});

describe('src/rovo/agent-prompt.md: the prompt of the agent', () => {
  const prompt = readFileSync(fileURLToPath(new URL('../../src/rovo/agent-prompt.md', import.meta.url)), 'utf8');

  it('names both actions and repeats a fixed message word for word', () => {
    expect(prompt).toContain('`get-proof-status`');
    expect(prompt).toContain('`list-open-questions`');
    expect(prompt).toContain('If the result has a `message`, reply with that message, word for word');
  });

  it('forbids deciding whether work qualifies and drafting answers for the engineer', () => {
    expect(prompt).toContain('Never decide, suggest or hint whether work qualifies');
    expect(prompt).toContain('Never write, draft, complete, improve or suggest an answer for the engineer');
  });

  it('covers both conversation starters', () => {
    expect(prompt).toContain('What would the IRS ask about this work?');
    expect(prompt).toContain('Which of my tickets still need proof?');
  });
});
