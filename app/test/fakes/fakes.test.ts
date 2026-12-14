import { describe, expect, it } from 'vitest';
import { LlmError } from '../../src/ports';
import type { Deps } from '../../src/ports';
import { APP_PERSON, DEFAULT_USER, caseSnapshot, epicSnapshot, issueSnap, makeFakes } from './index';

describe('makeFakes', () => {
  it('gives every port, usable as Deps, sharing one clock', () => {
    const f = makeFakes();
    const d: Deps = f;
    expect(Object.keys(d).sort()).toEqual(['clock', 'graph', 'jira', 'llm', 'queue', 'store']);
    f.clock.advance({ minutes: 1 });
    expect(f.jira.clock.now()).toBe(f.clock.now());
  });

  it('starts the clock at the given time', () => {
    expect(makeFakes({ now: '2027-01-15T09:00:00.000Z' }).clock.now()).toBe('2027-01-15T09:00:00.000Z');
  });
});

describe('FakeClock', () => {
  it('is fixed until advanced by hand, and newId is deterministic', () => {
    const { clock } = makeFakes({ now: '2026-12-08T12:00:00.000Z' });
    expect(clock.now()).toBe('2026-12-08T12:00:00.000Z');
    expect(clock.now()).toBe('2026-12-08T12:00:00.000Z');
    expect(clock.advance({ minutes: 16 })).toBe('2026-12-08T12:16:00.000Z');
    clock.advance({ days: 1, hours: 1, seconds: 5 });
    expect(clock.now()).toBe('2026-12-09T13:16:05.000Z');
    clock.set('2027-01-15T00:00:00.000Z');
    expect(clock.today()).toBe('2027-01-15');
    expect([clock.newId(), clock.newId()]).toEqual(['id-1', 'id-2']);
  });
});

describe('FakeLlm', () => {
  const req = { model: 'claude-haiku-5-5', system: 's', user: 'u', maxOutputTokens: 4000 };

  it('answers from a queue, in order, and records every request', async () => {
    const { llm } = makeFakes();
    llm.returns({ verdict: 'needs_answer' }, { inputTokens: 50, outputTokens: 7 }).throws(new LlmError('model_unavailable', 'gone')).returns({ verdict: 'routine' });
    expect(await llm.run(req)).toEqual({ args: { verdict: 'needs_answer' }, inputTokens: 50, outputTokens: 7 });
    await expect(llm.run({ ...req, model: 'other' })).rejects.toMatchObject({ kind: 'model_unavailable' });
    expect(await llm.run(req)).toEqual({ args: { verdict: 'routine' }, inputTokens: 1000, outputTokens: 200 });
    expect(llm.calls.map((c) => c.model)).toEqual(['claude-haiku-5-5', 'other', 'claude-haiku-5-5']);
    expect(llm.pending()).toBe(0);
  });

  it('with an empty queue uses the responder, or throws a plain Error', async () => {
    const { llm } = makeFakes();
    await expect(llm.run(req)).rejects.toThrow('FakeLlm: no reply queued for run()');
    expect(llm.calls).toHaveLength(1);
    llm.answer((r) => ({ echo: r.user }));
    expect((await llm.run(req)).args).toEqual({ echo: 'u' });
  });

  it('runText has its own queue and responder', async () => {
    const { llm } = makeFakes();
    llm.returnsText('{"veredicto":"califica"}');
    const r = await llm.runText({ model: 'm', prompt: 'p', maxOutputTokens: 10 });
    expect(r.text).toBe('{"veredicto":"califica"}');
    expect(llm.textCalls).toEqual([{ model: 'm', prompt: 'p', maxOutputTokens: 10 }]);
    llm.throwsText(new LlmError('failed', 'cut'));
    await expect(llm.runText({ model: 'm', prompt: 'p', maxOutputTokens: 10 })).rejects.toBeInstanceOf(LlmError);
  });
});

describe('FakeQueue', () => {
  it('keeps every message with its options, and take() empties it', async () => {
    const { queue } = makeFakes();
    await queue.push({ t: 'evaluate', epic: 'PW-1', reason: 'event' }, { delaySeconds: 20, serialKey: 'PW-1' });
    await queue.push({ t: 'sweep' }, { delaySeconds: 0, serialKey: null });
    expect(queue.messages).toEqual([
      { msg: { t: 'evaluate', epic: 'PW-1', reason: 'event' }, delaySeconds: 20, serialKey: 'PW-1' },
      { msg: { t: 'sweep' }, delaySeconds: 0, serialKey: null },
    ]);
    expect(queue.take()).toHaveLength(2);
    expect(queue.messages).toEqual([]);
  });

  it('push can fail on demand', async () => {
    const { queue } = makeFakes();
    queue.faults.fail('push');
    await expect(queue.push({ t: 'sweep' }, { delaySeconds: 0, serialKey: null })).rejects.toThrow();
    expect(queue.messages).toEqual([]);
  });
});

describe('FakeGraph', () => {
  it('gives the links set for a ticket, [] by default, or unavailable', async () => {
    const { graph } = makeFakes();
    const pr = { issue: 'PW-2', kind: 'pull_request' as const, id: '1', title: 'PW-2 Rewrite planner core', state: 'DECLINED', detail: null, url: null, author: null, date: null };
    graph.set('PW-2', [pr]);
    expect(await graph.linkedEvidence('10002', 'PW-2')).toEqual([pr]);
    expect(await graph.linkedEvidence('10003', 'PW-3')).toEqual([]);
    graph.set('PW-3', 'unavailable');
    expect(await graph.linkedEvidence('10003', 'PW-3')).toBe('unavailable');
    expect(graph.calls).toEqual([{ issueId: '10002', issueKey: 'PW-2' }, { issueId: '10003', issueKey: 'PW-3' }, { issueId: '10003', issueKey: 'PW-3' }]);
  });
});

describe('FakeJira', () => {
  const setup = () => {
    const f = makeFakes({ now: '2026-12-08T12:00:00.000Z' });
    f.jira.setEpic(epicSnapshot('PW-1', [issueSnap('PW-2', { assignee: { key: 'acc-kim', name: 'Kim' } }), issueSnap('PW-3', { done: true })]));
    return f;
  };

  it('getEpicSnapshot returns a copy of the epic set with setEpic, and throws for an unknown epic', async () => {
    const { jira } = setup();
    const s = await jira.getEpicSnapshot('PW-1');
    expect(s.issues.map((i) => i.key)).toEqual(['PW-2', 'PW-3']);
    s.issues.pop();
    expect((await jira.getEpicSnapshot('PW-1')).issues).toHaveLength(2);
    await expect(jira.getEpicSnapshot('PW-99')).rejects.toThrow('PW-99');
  });

  it('getIssueBrief finds children and the epic itself, by key or id', async () => {
    const { jira } = setup();
    expect(await jira.getIssueBrief('PW-2', 'app')).toEqual({ id: 'id-PW-2', key: 'PW-2', epicKey: 'PW-1', projectKey: 'PW', done: false, isSample: false, assignee: { key: 'acc-kim', name: 'Kim' }, canComment: true });
    expect((await jira.getIssueBrief('PW-1', 'user'))?.epicKey).toBe('PW-1');
    expect((await jira.getIssueBrief('id-PW-3', 'app'))?.key).toBe('PW-3');
    expect(await jira.getIssueBrief('PW-404', 'app')).toBeNull();
  });

  it('a loose ticket, a hidden ticket, a ticket without comment permission, and projects the viewer cannot see', async () => {
    const { jira } = setup();
    jira.setBrief({ id: '9', key: 'PW-9', epicKey: null, projectKey: 'PW', done: false, isSample: false, assignee: null, canComment: true });
    expect((await jira.getIssueBrief('PW-9', 'user'))?.epicKey).toBeNull();
    jira.hiddenFromUser.add('PW-2');
    expect(await jira.getIssueBrief('PW-2', 'user')).toBeNull();
    expect(await jira.getIssueBrief('PW-2', 'app')).not.toBeNull();
    jira.cannotComment.add('PW-3');
    expect((await jira.getIssueBrief('PW-3', 'user'))?.canComment).toBe(false);
    jira.setViewer({ projects: ['OTHER'] });
    expect(await jira.getIssueBrief('PW-3', 'user')).toBeNull();
    expect(await jira.getIssueBrief('PW-3', 'app')).not.toBeNull();
  });

  it('the default viewer is an admin who sees every known project; setViewer overrides parts', async () => {
    const { jira } = setup();
    expect(await jira.viewer()).toEqual({ person: DEFAULT_USER, isAdmin: true, projects: ['PW'] });
    jira.setViewer({ isAdmin: false, person: { key: 'acc-luis', name: 'Luis' } });
    expect(await jira.viewer()).toEqual({ person: { key: 'acc-luis', name: 'Luis' }, isAdmin: false, projects: ['PW'] });
  });

  it('postQuestionComment adds an app comment to the ticket and records it', async () => {
    const { jira } = setup();
    const qs = [{ issue: 'PW-2', test: 'uncertainty' as const, text: 'In PW-2: what was unknown?' }];
    const r = await jira.postQuestionComment('PW-2', { key: 'acc-kim', name: 'Kim' }, qs);
    expect(r).toEqual({ id: '10001', created: '2026-12-08T12:00:00.000Z' });
    expect(jira.questionComments).toEqual([{ issueKey: 'PW-2', mention: { key: 'acc-kim', name: 'Kim' }, qs, id: '10001', created: '2026-12-08T12:00:00.000Z' }]);
    const c = (await jira.getEpicSnapshot('PW-1')).issues[0]!.comments[0]!;
    expect(c).toMatchObject({ id: '10001', byApp: true, author: APP_PERSON, body: 'In PW-2: what was unknown?' });
  });

  it('postAnswerComment comments as the viewer, keeps the opId, and findCommentByOp finds it', async () => {
    const { jira, clock } = setup();
    clock.advance({ minutes: 3 });
    const r = await jira.postAnswerComment('PW-2', 'Tried 3 approaches', 'op-1');
    expect(r).toEqual({ id: '10001', created: '2026-12-08T12:03:00.000Z', author: DEFAULT_USER });
    expect(jira.answerComments[0]).toMatchObject({ issueKey: 'PW-2', text: 'Tried 3 approaches', opId: 'op-1' });
    expect((await jira.getEpicSnapshot('PW-1')).issues[0]!.comments[0]).toMatchObject({ id: '10001', byApp: false, author: DEFAULT_USER, body: 'Tried 3 approaches' });
    expect(await jira.findCommentByOp('PW-2', 'op-1')).toEqual(r);
    expect(await jira.findCommentByOp('PW-2', 'op-2')).toBeNull();
  });

  it('a lost response: the comment exists but the call throws', async () => {
    const { jira } = setup();
    jira.faults.fail('postAnswerComment', { after: true });
    await expect(jira.postAnswerComment('PW-2', 'text', 'op-9')).rejects.toThrow();
    expect(await jira.findCommentByOp('PW-2', 'op-9')).not.toBeNull();
  });

  it('helpers to add, edit and delete human comments and move tickets between epics', async () => {
    const { jira, clock } = setup();
    jira.setEpic(epicSnapshot('PW-10', [issueSnap('PW-11')]));
    const c = jira.addComment('PW-2', { author: { key: 'acc-kim', name: 'Kim' }, body: 'first' });
    expect(c).toMatchObject({ id: '10001', created: '2026-12-08T12:00:00.000Z', updated: null, byApp: false });
    clock.advance({ minutes: 1 });
    jira.editComment('PW-2', c.id, 'second', { key: 'acc-ana', name: 'Ana' });
    expect(jira.issue('PW-2').comments[0]).toMatchObject({ body: 'second', updated: '2026-12-08T12:01:00.000Z', updateAuthor: { key: 'acc-ana', name: 'Ana' } });
    jira.deleteComment('PW-2', c.id);
    expect(jira.issue('PW-2').comments).toEqual([]);
    jira.moveIssue('PW-2', 'PW-10');
    expect((await jira.getEpicSnapshot('PW-1')).issues.map((i) => i.key)).toEqual(['PW-3']);
    expect((await jira.getIssueBrief('PW-2', 'app'))?.epicKey).toBe('PW-10');
    jira.moveIssue('PW-3', null);
    expect((await jira.getIssueBrief('PW-3', 'app'))?.epicKey).toBeNull();
  });

  it('listProjects: derived from the epics, or set by hand; only those the viewer sees', async () => {
    const { jira } = setup();
    expect(await jira.listProjects()).toEqual([{ key: 'PW', name: 'PW', hasEpicType: true }]);
    jira.projects = [{ key: 'PW', name: 'Parcelwise', hasEpicType: true }, { key: 'OPS', name: 'Ops', hasEpicType: false }];
    expect((await jira.listProjects()).map((p) => p.key)).toEqual(['PW', 'OPS']);
    jira.setViewer({ projects: ['OPS'] });
    expect((await jira.listProjects()).map((p) => p.key)).toEqual(['OPS']);
  });

  it('createSample creates each ref once, saves after each step, and resumes after an interruption', async () => {
    const { jira } = setup();
    jira.sampleRefs = ['planner', 'planner/1', 'chat'];
    jira.sampleCommentRefs = ['planner/1#1'];
    const saved: unknown[] = [];
    jira.sampleInterruptAfter = 2;
    const empty = { issues: {}, comments: {}, finished: false };
    await expect(jira.createSample('DEMO', DEFAULT_USER, empty, async (p) => { saved.push(p); })).rejects.toThrow('interrupted');
    const last = saved[saved.length - 1] as typeof empty;
    expect(Object.keys(last.issues)).toEqual(['planner', 'planner/1']);
    let finishedWith: unknown = null;
    jira.onSampleFinished = (projectKey, p) => { finishedWith = { projectKey, p }; };
    const done = await jira.createSample('DEMO', DEFAULT_USER, last, async (p) => { saved.push(p); });
    expect(done.finished).toBe(true);
    expect(Object.keys(done.issues)).toEqual(['planner', 'planner/1', 'chat']);
    expect(Object.keys(done.comments)).toEqual(['planner/1#1']);
    expect(jira.sampleCreated.map((c) => c.ref)).toEqual(['planner', 'planner/1', 'chat']);
    expect(done.issues.planner!.key).toMatch(/^DEMO-\d+$/);
    expect(finishedWith).toEqual({ projectKey: 'DEMO', p: done });
  });
});

describe('caseSnapshot', () => {
  it('loads a frozen case as an EpicSnapshot', () => {
    const s = caseSnapshot('caso-08');
    expect(s.issues).toHaveLength(5);
    expect(JSON.stringify(s)).toContain("tried a few things, the obvious ones didn't help much");
  });
});
