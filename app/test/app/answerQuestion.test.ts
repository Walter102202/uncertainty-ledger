import { describe, expect, it } from 'vitest';
import { answerQuestion, evaluateNow } from '../../src/app/answerQuestion';
import { LIMITS, evaluateEpicWith } from '../../src/app/evaluateEpic';
import { ingestEvent } from '../../src/app/ingestEvent';
import { DEFAULT_USER, epicSnapshot, issueSnap, makeFakes, makeViewer } from '../fakes';
import type { StoredQuestion } from '../../src/core/types';
import { contentHash } from '../../src/core/ledger/chain';
import { ANA } from './build';
import { ANSWER, EPIC, askExperimentation, planner, testCore, vagueEvaluation } from './scenario';

async function setup(o: { question?: Partial<StoredQuestion> | null } = {}) {
  const f = makeFakes();
  f.jira.setEpic(planner());
  await f.store.saveSettings({ activeProjects: ['PW'] });
  if (o.question !== null) {
    await f.store.addQuestion({
      epic: EPIC, issue: 'PW-1502', test: 'experimentation', text: askExperimentation.text, status: 'open', outcome: null,
      askedAt: '2026-12-08T11:00:00.000Z', askedOf: ANA, commentId: '9000', ...o.question,
    });
  }
  const viewer = makeViewer({ projects: ['PW'] });
  const answer = (opId = 'op-1', text = ANSWER, issueKey = 'PW-1502') => answerQuestion(f, viewer, { issueKey, text, opId });
  const answerRows = () => f.store.state.ledger.filter((r) => r.kind === 'answer');
  return { f, viewer, answer, answerRows };
}

describe('answerQuestion', () => {
  it('posts the answer as the user, stores it with the Jira date and requests an evaluation', async () => {
    const t = await setup();
    const { ledgerId } = await t.answer();
    expect(t.f.jira.answerComments).toEqual([expect.objectContaining({ issueKey: 'PW-1502', text: ANSWER, opId: 'op-1', author: DEFAULT_USER })]);
    const posted = t.f.jira.answerComments[0]!;
    expect(t.answerRows()).toEqual([expect.objectContaining({
      id: ledgerId, epic: EPIC, issue: 'PW-1502', text: ANSWER, author: DEFAULT_USER, jiraDate: posted.created,
      sourceId: `comment:${posted.id}@${posted.created}`, supersedes: null,
    })]);
    expect(t.f.store.state.questions[0]!.status).toBe('answered');
    expect(t.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: EPIC, reason: 'answer' }, delaySeconds: 0, serialKey: EPIC }]);
  });

  it('double_click_posts_one_comment_and_one_row', async () => {
    const t = await setup();
    const first = await t.answer('op-1');
    const second = await t.answer('op-1');
    expect(second).toEqual(first);
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
    expect(t.f.queue.messages).toHaveLength(1);
    // A late retry, once the evaluation has started, does not request another
    t.f.queue.take();
    await t.f.store.tryLockEpic(EPIC, 'evaluation', t.f.clock.now());
    await t.f.store.unlockEpic(EPIC, 'evaluation');
    expect(await t.answer('op-1')).toEqual(first);
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('review 1: a simultaneous double click with the same opId posts a single comment', async () => {
    const t = await setup();
    const results = await Promise.allSettled([t.answer('op-1'), t.answer('op-1')]);
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'IN_PROGRESS' });
  });

  it('review 2: the same opId with a different text is rejected', async () => {
    const t = await setup();
    await t.answer('op-1', ANSWER);
    await expect(t.answer('op-1', 'Something else entirely, typed later.')).rejects.toMatchObject({ code: 'OP_REUSED' });
    expect(t.answerRows().map((r) => r.text)).toEqual([ANSWER]);
    expect(t.f.jira.answerComments).toHaveLength(1);
  });

  it('review 2: after a cut-off call, a retry with a different text does not adopt the first comment', async () => {
    const t = await setup();
    t.f.store.faults.fail('appendLedger');                       // the comment was posted and the call died
    await expect(t.answer('op-1', ANSWER)).rejects.toThrow();
    await expect(t.answer('op-1', 'Something else entirely, typed later.')).rejects.toMatchObject({ code: 'OP_REUSED' });
    expect(t.answerRows()).toHaveLength(0);
    await t.answer('op-1', ANSWER);
    expect(t.answerRows().map((r) => r.text)).toEqual([ANSWER]);
    expect(t.f.jira.answerComments).toHaveLength(1);
  });

  it('after a cut-off call, a different text with the same opId is never written over the first comment', async () => {
    const t = await setup();
    const other = 'Something else entirely, typed later.';
    t.f.store.faults.fail('appendLedger');                       // the comment with ANSWER was posted and the call died
    await expect(t.answer('op-1', ANSWER)).rejects.toThrow();
    await expect(t.answer('op-1', other)).rejects.toMatchObject({ code: 'OP_REUSED' });
    await expect(t.answer('op-1', other)).rejects.toMatchObject({ code: 'OP_REUSED' });   // and not the second time either
    expect(t.answerRows()).toHaveLength(0);
    expect(t.f.jira.answerComments.map((c) => c.text)).toEqual([ANSWER]);
    await t.answer('op-1', ANSWER);
    expect(t.answerRows().map((r) => r.text)).toEqual([ANSWER]);
  });

  it('a different text with the same opId, repeated after finishing, is still rejected', async () => {
    const t = await setup();
    const other = 'Something else entirely, typed later.';
    await t.answer('op-1', ANSWER);
    await expect(t.answer('op-1', other)).rejects.toMatchObject({ code: 'OP_REUSED' });
    await expect(t.answer('op-1', other)).rejects.toMatchObject({ code: 'OP_REUSED' });
    expect(t.answerRows().map((r) => r.text)).toEqual([ANSWER]);
  });

  it('review 10: if the evaluation could not be queued, a retry with the same opId queues it', async () => {
    const t = await setup();
    t.f.queue.faults.fail('push');
    await expect(t.answer('op-1')).rejects.toMatchObject({ code: 'NOT_QUEUED' });
    expect(t.answerRows()).toHaveLength(1);
    expect(t.f.queue.messages).toHaveLength(0);
    await t.answer('op-1');
    expect(t.f.queue.messages).toHaveLength(1);
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
  });

  it('lost_response_adopts_comment_by_op_id', async () => {
    const t = await setup();
    t.f.jira.faults.fail('postAnswerComment', { after: true });   // Jira created the comment, the response was lost
    const { ledgerId } = await t.answer('op-1');                  // the same call looks it up by opId and adopts it
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toEqual([expect.objectContaining({ id: ledgerId, sourceId: `comment:${t.f.jira.answerComments[0]!.id}@${t.f.jira.answerComments[0]!.created}` })]);
    expect(t.f.queue.messages).toHaveLength(1);
  });

  it('Jira review 5: if the response is lost and the lookup by opId fails, it does not post again and asks for a retry', async () => {
    const t = await setup();
    t.f.jira.faults.fail('postAnswerComment', { after: true });   // Jira created the comment, the response was lost
    t.f.jira.faults.fail('findCommentByOp');                      // and there was no way to know if it was created
    await expect(t.answer('op-1')).rejects.toMatchObject({ code: 'IN_PROGRESS' });
    expect(t.f.jira.answerComments).toHaveLength(1);
    const { ledgerId } = await t.answer('op-1');                  // the retry looks it up before posting and adopts it
    expect(t.f.jira.answerComments).toHaveLength(1);
    const posted = t.f.jira.answerComments[0]!;
    expect(t.answerRows()).toEqual([expect.objectContaining({ id: ledgerId, sourceId: `comment:${posted.id}@${posted.created}` })]);
  });

  it('Jira review 5: while the lookup keeps failing, every retry ends in IN_PROGRESS without posting', async () => {
    const t = await setup();
    t.f.jira.faults.fail('postAnswerComment', { after: true });
    t.f.jira.faults.fail('findCommentByOp', { times: 3 });
    for (let k = 0; k < 3; k++) await expect(t.answer('op-1')).rejects.toMatchObject({ code: 'IN_PROGRESS' });
    expect(t.f.jira.answerComments).toHaveLength(1);
    await t.answer('op-1');
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
  });

  it('Jira review 5: if the lookup failed but the comment was never created, the retry posts it once', async () => {
    const t = await setup();
    t.f.jira.faults.fail('postAnswerComment');                    // Jira rejected it: it was not created
    t.f.jira.faults.fail('findCommentByOp');
    await expect(t.answer('op-1')).rejects.toMatchObject({ code: 'IN_PROGRESS' });
    expect(t.f.jira.answerComments).toHaveLength(0);
    await t.answer('op-1');
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
  });

  it('Jira review 5: if another call is posting and the lookup fails, it answers IN_PROGRESS', async () => {
    const t = await setup();
    await t.f.store.reserveOp('op-1#PW-1502');                                     // another call reserved the operation
    await t.f.store.finishOp('op-1#PW-1502#text', { hash: contentHash(ANSWER.trim()) });   // and bound the text, without finishing
    t.f.jira.faults.fail('findCommentByOp');
    await expect(t.answer('op-1')).rejects.toMatchObject({ code: 'IN_PROGRESS' });
    expect(t.f.jira.answerComments).toHaveLength(0);
  });

  it('if the call that reserved the operation has not bound its text yet, it answers IN_PROGRESS without posting', async () => {
    const t = await setup();
    await t.f.store.reserveOp('op-1#PW-1502');
    await expect(t.answer('op-1')).rejects.toMatchObject({ code: 'IN_PROGRESS' });
    expect(t.f.jira.answerComments).toHaveLength(0);
    expect(t.answerRows()).toHaveLength(0);
  });

  it('a call that died after posting is finished by its retry, without posting again', async () => {
    const t = await setup();
    t.f.store.faults.fail('appendLedger');
    await expect(t.answer('op-1')).rejects.toThrow();
    const { ledgerId } = await t.answer('op-1');
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toEqual([expect.objectContaining({ id: ledgerId })]);
    expect(t.f.queue.messages).toHaveLength(1);
  });

  it('if Jira rejected the comment and it was never created, the retry with the same opId posts it', async () => {
    const t = await setup();
    t.f.jira.faults.fail('postAnswerComment');
    await expect(t.answer('op-1')).rejects.toThrow();
    expect(t.f.jira.answerComments).toHaveLength(0);
    await t.answer('op-1');
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
    expect(await t.answer('op-1')).toEqual({ ledgerId: t.answerRows()[0]!.id });   // and afterwards returns the same
  });

  it('retry_after_crash_before_enqueue_still_requests_evaluation', async () => {
    const t = await setup();
    t.f.store.faults.fail('markQueued');
    await expect(t.answer('op-1')).rejects.toThrow();
    expect(t.f.queue.messages).toHaveLength(0);
    await t.answer('op-1');
    expect(t.f.queue.messages).toHaveLength(1);
    expect(t.f.jira.answerComments).toHaveLength(1);
    expect(t.answerRows()).toHaveLength(1);
  });

  it('answer_without_open_question_is_rejected', async () => {
    for (const question of [null, { status: 'answered' as const }, { status: 'closed' as const, outcome: 'resolved' as const }]) {
      const t = await setup({ question });
      await expect(t.answer()).rejects.toMatchObject({ code: 'NO_OPEN_QUESTION' });
      expect(t.f.jira.answerComments).toHaveLength(0);
      expect(t.answerRows()).toHaveLength(0);
    }
  });

  it('user_without_comment_permission_gets_cannot_comment', async () => {
    const t = await setup();
    t.f.jira.cannotComment.add('PW-1502');
    await expect(t.answer()).rejects.toMatchObject({ code: 'CANNOT_COMMENT', message: "You don't have permission to comment on this ticket." });
    expect(t.f.jira.answerComments).toHaveLength(0);
  });

  it('a ticket the user cannot see gives NOT_FOUND', async () => {
    const t = await setup();
    t.f.jira.hiddenFromUser.add('PW-1502');
    await expect(t.answer()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(t.answer('op-2', ANSWER, 'XX-1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('an empty or too long text gives BAD_TEXT', async () => {
    const t = await setup();
    await expect(t.answer('op-1', '   \n ')).rejects.toMatchObject({ code: 'BAD_TEXT' });
    await expect(t.answer('op-2', 'x'.repeat(LIMITS.maxAnswerChars + 1))).rejects.toMatchObject({ code: 'BAD_TEXT' });
    expect(t.f.jira.answerComments).toHaveLength(0);
    await t.answer('op-3', 'x'.repeat(LIMITS.maxAnswerChars));
    expect(t.f.jira.answerComments).toHaveLength(1);
  });

  it('panel_answer_then_its_event_makes_one_answer_row', async () => {
    const t = await setup();
    await t.answer('op-1');
    const posted = t.f.jira.answerComments[0]!;
    t.f.queue.take();
    await ingestEvent(t.f, { t: 'comment', issue: 'PW-1502', commentId: posted.id, self: false });
    t.f.llm.returns(vagueEvaluation(t.f.jira.epics.get(EPIC)!));
    await evaluateEpicWith(testCore(), t.f, EPIC, 'answer');
    expect(t.answerRows()).toHaveLength(1);
  });
});

describe('wiring review: the opId is bound to the ticket', () => {
  it('the same opId and text on another ticket stores the answer on that ticket, without reusing the result of the first', async () => {
    const t = await setup();
    t.f.jira.setEpic(epicSnapshot('SEC-1', [issueSnap('SEC-2', { assignee: ANA })]));
    await t.f.store.saveSettings({ activeProjects: ['PW', 'SEC'] });
    await t.f.store.addQuestion({
      epic: 'SEC-1', issue: 'SEC-2', test: 'uncertainty', text: 'In SEC-2: what was unknown?', status: 'open', outcome: null,
      askedAt: '2026-12-08T11:00:00.000Z', askedOf: ANA, commentId: '9001',
    });
    t.f.jira.setViewer({ projects: ['SEC'] });                   // first session: sees SEC
    const onSec = await t.answer('op-shared', ANSWER, 'SEC-2');
    t.f.jira.setViewer({ projects: ['PW'] });                    // second session: sees only PW, same opId and text
    const onPw = await t.answer('op-shared', ANSWER, 'PW-1502');
    expect(onPw.ledgerId).not.toBe(onSec.ledgerId);
    expect(t.f.jira.answerComments.map((c) => c.issueKey)).toEqual(['SEC-2', 'PW-1502']);
    expect(t.answerRows().map((r) => [r.issue, r.id])).toEqual([['SEC-2', onSec.ledgerId], ['PW-1502', onPw.ledgerId]]);
    // And each ticket still returns its own result on a retry
    expect(await t.answer('op-shared', ANSWER, 'PW-1502')).toEqual(onPw);
    t.f.jira.setViewer({ projects: ['SEC'] });
    expect(await t.answer('op-shared', ANSWER, 'SEC-2')).toEqual(onSec);
  });
});

describe('evaluateNow', () => {
  it('requests a manual evaluation, with no delay', async () => {
    const t = await setup();
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' })).toEqual({ queued: true });
    expect(t.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: EPIC, reason: 'manual', requestId: expect.any(String) }, delaySeconds: 0, serialKey: EPIC }]);
  });

  it('a click the queue delivers twice pays for a single evaluation; another click, another one', async () => {
    const t = await setup();
    const take = () => t.f.queue.take()[0]!.msg as { t: 'evaluate'; epic: string; reason: 'manual'; requestId?: string };
    await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' });
    const msg = take();
    t.f.llm.returns(vagueEvaluation(t.f.jira.epics.get(EPIC)!)).returns(vagueEvaluation(t.f.jira.epics.get(EPIC)!));
    await evaluateEpicWith(testCore(), t.f, msg.epic, msg.reason, msg.requestId);   // first delivery
    expect(await evaluateEpicWith(testCore(), t.f, msg.epic, msg.reason, msg.requestId)).toEqual({ skipped: 'unchanged' });   // repeated
    expect(t.f.llm.calls).toHaveLength(1);
    await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' });                          // a new click, on purpose
    const again = take();
    expect(again.requestId).not.toBe(msg.requestId);
    expect(await evaluateEpicWith(testCore(), t.f, again.epic, again.reason, again.requestId)).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(2);
  });

  it('with a request already pending, it says it is queued and does not queue another', async () => {
    const t = await setup();
    await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' });
    expect(await evaluateNow(t.f, t.viewer, { issueKey: EPIC })).toEqual({ queued: true });
    expect(t.f.queue.messages).toHaveLength(1);
  });

  it('if it could not be queued, it says so', async () => {
    const t = await setup();
    t.f.queue.faults.fail('push');
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' })).toEqual({ queued: false });
  });

  it('a ticket the user cannot see gives NOT_FOUND', async () => {
    const t = await setup();
    t.f.jira.hiddenFromUser.add('PW-1502');
    await expect(evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('an epic from another project is not queued, whether or not that project is activated (the block rule: same epic, same project)', async () => {
    const t = await setup();
    t.f.jira.setBrief({ id: '20001', key: 'SEC-1', epicKey: 'SEC-1', projectKey: 'SEC', done: false, isSample: false, assignee: null, canComment: true });
    t.f.jira.setBrief({ id: '20002', key: 'PW-1600', epicKey: 'SEC-1', projectKey: 'PW', done: false, isSample: false, assignee: null, canComment: true });
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1600' })).toEqual({ queued: false });
    await t.f.store.saveSettings({ activeProjects: ['PW', 'SEC'] });
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1600' })).toEqual({ queued: false });
    expect(t.f.queue.messages).toHaveLength(0);
    expect(t.f.store.state.components.has('SEC-1')).toBe(false);
    // the epic itself, from its own block, is queued
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'SEC-1' })).toEqual({ queued: true });
  });

  it('an epic the viewer cannot see (security level) is not queued from a child', async () => {
    const t = await setup();
    t.f.jira.hiddenFromUser.add(EPIC);
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' })).toEqual({ queued: false });
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('with no epic, or with the project not activated, it requests nothing', async () => {
    const t = await setup();
    t.f.jira.moveIssue('PW-1505', null);
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1505' })).toEqual({ queued: false });
    await t.f.store.saveSettings({ activeProjects: [] });
    expect(await evaluateNow(t.f, t.viewer, { issueKey: 'PW-1502' })).toEqual({ queued: false });
    expect(t.f.queue.messages).toHaveLength(0);
  });
});
