import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PanelView } from '../../src/core/types';
import { makeResolver } from '../../src/entry/resolvers/kit';
import { PANEL_RESOLVERS } from '../../src/entry/resolvers/panel';
import { ANA } from '../app/world';
import { ANSWER, EPIC, askExperimentation, planner } from '../app/scenario';
import { call, codeOf, edgeWorld } from './support';

afterEach(() => { vi.restoreAllMocks(); });

const ENGINEER = { person: ANA, isAdmin: false, projects: ['PW'] };

async function panelWorld(o: { question?: boolean } = {}) {
  const { w, edge } = edgeWorld(ENGINEER);
  w.f.jira.setEpic(planner());
  await w.settings({ activeProjects: ['PW'] });
  if (o.question) {
    await w.f.store.addQuestion({ epic: EPIC, issue: 'PW-1502', test: 'experimentation', text: askExperimentation.text, status: 'open',
      outcome: null, askedAt: '2026-12-08T11:00:00.000Z', askedOf: ANA, commentId: '9000' });
  }
  const fn = makeResolver(PANEL_RESOLVERS, edge);
  return { w, fn, /** session: null = a call with no account in the session */
    invoke: (name: string, payload: unknown, session: string | null = ANA.key) => call(fn, name, payload, session ?? undefined) };
}

describe('panel resolvers (jira:issueContext)', () => {
  it('serves exactly the four calls of the ticket block', () => {
    expect(Object.keys(PANEL_RESOLVERS).sort()).toEqual(['evaluateNow', 'getPanelView', 'loadLinkedEvidence', 'saveAnswer']);
  });

  it('getPanelView { issueKey } returns the block of a ticket the viewer can see', async () => {
    const t = await panelWorld({ question: true });
    const view = await t.invoke('getPanelView', { issueKey: 'PW-1502', viewer: { isAdmin: true } }) as PanelView;
    expect(view.epic?.key).toBe(EPIC);
    expect(view.questions.map((q) => q.text)).toEqual([askExperimentation.text]);
    expect(view.canAnswer).toBe(true);
  });

  it('row "see the block": a ticket the viewer cannot see in Jira is FORBIDDEN', async () => {
    const t = await panelWorld();
    t.w.f.jira.hiddenFromUser.add('PW-1502');
    expect(await codeOf(t.invoke('getPanelView', { issueKey: 'PW-1502' }))).toBe('FORBIDDEN');
  });

  it('getPanelView without an issue key is BAD_INPUT', async () => {
    const t = await panelWorld();
    expect(await codeOf(t.invoke('getPanelView', {}))).toBe('BAD_INPUT');
    expect(await codeOf(t.invoke('getPanelView', { issueKey: 42 }))).toBe('BAD_INPUT');
  });

  it('saveAnswer { issueKey, text, opId } posts the answer once and returns { ledgerId }', async () => {
    const t = await panelWorld({ question: true });
    const first = await t.invoke('saveAnswer', { issueKey: 'PW-1502', text: ANSWER, opId: 'op-1' }) as { ledgerId: number };
    const again = await t.invoke('saveAnswer', { issueKey: 'PW-1502', text: ANSWER, opId: 'op-1' });
    expect(again).toEqual(first);
    expect(t.w.f.jira.answerComments).toEqual([expect.objectContaining({ issueKey: 'PW-1502', text: ANSWER, opId: 'op-1', author: ANA })]);
    expect(t.w.f.store.state.ledger.find((r) => r.id === first.ledgerId)?.kind).toBe('answer');
  });

  it('row "answer": someone who cannot comment on the ticket gets CANNOT_COMMENT', async () => {
    const t = await panelWorld({ question: true });
    t.w.f.jira.cannotComment.add('PW-1502');
    expect(await codeOf(t.invoke('saveAnswer', { issueKey: 'PW-1502', text: ANSWER, opId: 'op-1' }))).toBe('CANNOT_COMMENT');
    expect(t.w.f.jira.answerComments).toHaveLength(0);
  });

  it('saveAnswer with a text that is not text is BAD_TEXT, and without opId is BAD_INPUT', async () => {
    const t = await panelWorld({ question: true });
    expect(await codeOf(t.invoke('saveAnswer', { issueKey: 'PW-1502', text: 12, opId: 'op-1' }))).toBe('BAD_TEXT');
    expect(await codeOf(t.invoke('saveAnswer', { issueKey: 'PW-1502', text: ANSWER }))).toBe('BAD_INPUT');
    expect(t.w.f.jira.answerComments).toHaveLength(0);
  });

  it('evaluateNow { issueKey } queues a manual evaluation of the epic', async () => {
    const t = await panelWorld();
    expect(await t.invoke('evaluateNow', { issueKey: 'PW-1502' })).toEqual({ queued: true });
    expect(t.w.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: EPIC, reason: 'manual', requestId: expect.any(String) }, delaySeconds: 0, serialKey: EPIC }]);
  });

  it('row "Evaluate now": a ticket the viewer cannot see is NOT_FOUND and queues nothing', async () => {
    const t = await panelWorld();
    t.w.f.jira.hiddenFromUser.add('PW-1502');
    expect(await codeOf(t.invoke('evaluateNow', { issueKey: 'PW-1502' }))).toBe('NOT_FOUND');
    expect(t.w.f.queue.messages).toHaveLength(0);
  });

  it('no session account: every call is FORBIDDEN', async () => {
    const t = await panelWorld({ question: true });
    for (const name of Object.keys(PANEL_RESOLVERS)) {
      expect(await codeOf(t.invoke(name, { issueKey: 'PW-1502', text: ANSWER, opId: 'op-1' }, null))).toBe('FORBIDDEN');
    }
    expect(t.w.f.jira.answerComments).toHaveLength(0);
    expect(t.w.f.queue.messages).toHaveLength(0);
  });

  it('loadLinkedEvidence { issueKey }: what Teamwork Graph gives the person for a ticket they can see, never INTERNAL', async () => {
    const t = await panelWorld();
    const pr = { issue: 'PW-1502', kind: 'pull_request' as const, id: 'ari:pr:1', title: 'PW-1502 Rewrite planner core', state: 'DECLINED',
      detail: null, url: 'https://github.com/acme/planner/pull/1', author: null, date: '2026-05-12T10:00:00.000Z' };
    t.w.f.graph.set('PW-1502', [pr]);
    expect(await t.invoke('loadLinkedEvidence', { issueKey: 'PW-1502' })).toEqual([pr]);
    t.w.f.graph.set('PW-1502', 'unavailable');
    expect(await t.invoke('loadLinkedEvidence', { issueKey: 'PW-1502' })).toBe('unavailable');
    expect(await codeOf(t.invoke('loadLinkedEvidence', {}))).toBe('BAD_INPUT');
  });

  describe('the ticket comes from the Forge invocation context (jira:issueContext), not from the payload', () => {
    it('getPanelView without issueKey in the payload uses the open ticket', async () => {
      const t = await panelWorld({ question: true });
      const view = await call(t.fn, 'getPanelView', {}, ANA.key, { contextIssue: 'PW-1502' }) as PanelView;
      expect(view.epic?.key).toBe(EPIC);
      expect(view.questions.map((q) => q.text)).toEqual([askExperimentation.text]);
    });

    it('a payload naming another ticket than the open one is FORBIDDEN, for every call, and changes nothing', async () => {
      const t = await panelWorld({ question: true });
      for (const name of Object.keys(PANEL_RESOLVERS)) {
        const code = await codeOf(call(t.fn, name, { issueKey: 'PW-1503', text: ANSWER, opId: 'op-1' }, ANA.key, { contextIssue: 'PW-1502' }));
        expect(code, name).toBe('FORBIDDEN');
      }
      expect(t.w.f.jira.answerComments).toHaveLength(0);
      expect(t.w.f.queue.messages).toHaveLength(0);
    });

    it('saveAnswer and evaluateNow act on the open ticket', async () => {
      const t = await panelWorld({ question: true });
      await call(t.fn, 'saveAnswer', { text: ANSWER, opId: 'op-1' }, ANA.key, { contextIssue: 'PW-1502' });
      expect(t.w.f.jira.answerComments.map((a) => a.issueKey)).toEqual(['PW-1502']);
      expect(await call(t.fn, 'evaluateNow', { issueKey: 'PW-1502' }, ANA.key, { contextIssue: 'PW-1502' })).toEqual({ queued: true });
    });
  });

  it('loadLinkedEvidence checks the ticket first: one the person cannot see is FORBIDDEN', async () => {
    const t = await panelWorld();
    t.w.f.jira.hiddenFromUser.add('PW-1502');
    expect(await codeOf(t.invoke('loadLinkedEvidence', { issueKey: 'PW-1502' }))).toBe('FORBIDDEN');
    expect(await codeOf(t.invoke('loadLinkedEvidence', { issueKey: 'NOPE-1' }))).toBe('FORBIDDEN');
  });
});
