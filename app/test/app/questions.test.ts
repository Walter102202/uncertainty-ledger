import { describe, expect, it } from 'vitest';
import { planPublish, planQuestions, publishPending } from '../../src/app/questions';
import { LIMITS, evaluateEpicWith } from '../../src/app/evaluateEpic';
import type { QuestionDraft } from '../../src/core/types';
import { makeFakes } from '../fakes';
import { ANA, LUIS, comment, evaluation, issue, question, snapshot } from './build';
import { ANSWER, EPIC, askExperimentation, planner, says, testCore, vagueEvaluation } from './scenario';

const T0 = '2026-12-08T10:00:00.000Z';
const ask = (issueKey: string, test: QuestionDraft['test']): QuestionDraft => ({ issue: issueKey, test, text: `In ${issueKey}: new question about ${test}?` });

describe('planQuestions', () => {
  it('closes as resolved the question whose test is already shown', () => {
    const plan = planQuestions(evaluation('needs_answer', { shown: ['experimentation'], questions: [ask('PW-1502', 'uncertainty')] }), [
      question(1, 'PW-1502', 'experimentation', T0, { status: 'answered' }),
      question(2, 'PW-1503', 'experimentation', T0),
    ]);
    expect(plan.close).toEqual([{ id: 1, outcome: 'resolved' }, { id: 2, outcome: 'resolved' }]);
  });

  it('closes as insufficient the answered one whose test is still missing, and asks again', () => {
    const plan = planQuestions(evaluation('needs_answer', { questions: [ask('PW-1502', 'experimentation')] }), [
      question(1, 'PW-1502', 'experimentation', T0, { status: 'answered' }),
    ]);
    expect(plan.close).toEqual([{ id: 1, outcome: 'insufficient' }]);
    expect(plan.add).toEqual([ask('PW-1502', 'experimentation')]);
  });

  it('does not repeat a question still open for the same ticket and test', () => {
    const plan = planQuestions(evaluation('needs_answer', { questions: [ask('PW-1502', 'experimentation'), ask('PW-1503', 'experimentation')] }), [
      question(1, 'PW-1502', 'experimentation', T0),
    ]);
    expect(plan.close).toEqual([]);
    expect(plan.add).toEqual([ask('PW-1503', 'experimentation')]);
  });

  it('if the result is no longer needs_answer: the answered one still missing, insufficient; the open ones, dropped; no new ones', () => {
    const plan = planQuestions(evaluation('routine', { questions: [ask('PW-1502', 'uncertainty')] }), [
      question(1, 'PW-1502', 'experimentation', T0),
      question(2, 'PW-1503', 'uncertainty', T0, { status: 'answered' }),
      question(3, 'PW-1503', 'technological', T0, { status: 'closed', outcome: 'insufficient' }),
    ]);
    expect(plan.close).toEqual([{ id: 1, outcome: 'dropped' }, { id: 2, outcome: 'insufficient' }]);   // review 12: answered first
    expect(plan.add).toEqual([]);
  });

  // An evaluation for new links can sharpen the open question
  describe('replaceOpen (evaluation with reason links)', () => {
    const sharper: QuestionDraft = { issue: 'PW-1502', test: 'experimentation', text: 'In PW-1502 two pull requests were closed without merge. What did each one try?' };

    it('a different question for the same ticket and test replaces the open one, which is closed as dropped', () => {
      const plan = planQuestions(evaluation('needs_answer', { questions: [sharper] }), [question(1, 'PW-1502', 'experimentation', T0)], { replaceOpen: true });
      expect(plan.close).toEqual([{ id: 1, outcome: 'dropped' }]);
      expect(plan.add).toEqual([sharper]);
    });

    it('the same question, word for word, is not replaced', () => {
      const open = question(1, 'PW-1502', 'experimentation', T0);
      const plan = planQuestions(evaluation('needs_answer', { questions: [{ issue: 'PW-1502', test: 'experimentation', text: open.text }] }), [open], { replaceOpen: true });
      expect(plan).toEqual({ close: [], add: [] });
    });

    it('open questions on another ticket or another test stay open', () => {
      const plan = planQuestions(evaluation('needs_answer', { questions: [sharper] }), [
        question(1, 'PW-1503', 'experimentation', T0),
        question(2, 'PW-1502', 'uncertainty', T0),
      ], { replaceOpen: true });
      expect(plan.close).toEqual([]);
      expect(plan.add).toEqual([sharper]);
    });

    it('without replaceOpen, the usual rule: the open one stays and the new one does not go in', () => {
      const plan = planQuestions(evaluation('needs_answer', { questions: [sharper] }), [question(1, 'PW-1502', 'experimentation', T0)]);
      expect(plan).toEqual({ close: [], add: [] });
    });
  });
});

describe('planPublish', () => {
  const s = snapshot('PW-1500', [
    issue('PW-1502', { assignee: LUIS }),
    issue('PW-1503', { comments: [1, 2, 3].map((n) => comment(`a${n}`, 'app question', T0, { byApp: true })) }),
  ]);

  it('groups by ticket the open questions not yet posted and mentions the ticket assignee', () => {
    const open = [
      question(1, 'PW-1502', 'experimentation', T0, { commentId: null, askedOf: ANA }),
      question(2, 'PW-1502', 'uncertainty', T0, { commentId: null }),
      question(3, 'PW-1502', 'technological', T0),                       // already posted
      question(4, 'PW-1502', 'permitted_purpose', T0, { commentId: null, status: 'answered' }),
    ];
    const plan = planPublish(open, s, new Map(), 3);
    expect(plan).toEqual([{ issue: 'PW-1502', mention: LUIS, questions: [open[0], open[1]] }]);
  });

  it('review 13: mentions the current assignee; with no assignee, nobody', () => {
    const unassigned = snapshot('PW-1500', [issue('PW-1502', { assignee: null })]);
    const open = [question(1, 'PW-1502', 'experimentation', T0, { commentId: null, askedOf: ANA })];
    expect(planPublish(open, unassigned, new Map(), 3)).toEqual([{ issue: 'PW-1502', mention: null, questions: open }]);
  });

  it('does not post on a ticket that already has the maximum of app comments, counting the ones from this pass', () => {
    const open = [question(1, 'PW-1503', 'experimentation', T0, { commentId: null }), question(2, 'PW-1502', 'uncertainty', T0, { commentId: null })];
    expect(planPublish(open, s, new Map(), 3).map((p) => p.issue)).toEqual(['PW-1502']);
    expect(planPublish(open, s, new Map([['PW-1502', 3]]), 3)).toEqual([]);
  });

  it('does not post on a ticket that is no longer in the epic', () => {
    expect(planPublish([question(1, 'PW-1999', 'experimentation', T0, { commentId: null })], s, new Map(), 3)).toEqual([]);
  });
});

describe('a lost response from Jira does not post the same question twice', () => {
  async function setup() {
    const f = makeFakes();
    f.jira.setEpic(planner());
    await f.store.saveSettings({ activeProjects: ['PW'] });
    const qid = await f.store.addQuestion({
      epic: EPIC, issue: 'PW-1502', test: 'experimentation', text: askExperimentation.text, status: 'open', outcome: null,
      askedAt: f.clock.now(), askedOf: ANA, commentId: null,
    });
    f.clock.advance({ minutes: 1 });
    const read = () => f.jira.getEpicSnapshot(EPIC);
    const stored = () => f.store.state.questions.find((q) => q.id === qid)!;
    return { f, read, stored };
  }

  it('Jira created the comment and the response was lost: neither the rest of that pass nor the next one posts it again', async () => {
    const t = await setup();
    const s = await t.read();
    const posted = new Map<string, number>();
    t.f.jira.faults.fail('postQuestionComment', { after: true });
    await publishPending(t.f, s, posted, LIMITS.maxAppCommentsPerIssue);    // step 4
    await publishPending(t.f, s, posted, LIMITS.maxAppCommentsPerIssue);    // step 9 of the same pass, with the same read
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.stored().commentId).toBeNull();
    t.f.clock.advance({ minutes: 5 });
    await publishPending(t.f, await t.read(), new Map(), LIMITS.maxAppCommentsPerIssue);   // the next pass
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.stored().commentId).toBe(t.f.jira.questionComments[0]!.id);
  });

  it('if saving the comment id fails, the next pass adopts the one already in Jira', async () => {
    const t = await setup();
    t.f.store.faults.fail('updateQuestion');
    await expect(publishPending(t.f, await t.read(), new Map(), LIMITS.maxAppCommentsPerIssue)).rejects.toThrow();
    expect(t.f.jira.questionComments).toHaveLength(1);
    await publishPending(t.f, await t.read(), new Map(), LIMITS.maxAppCommentsPerIssue);
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.stored().commentId).toBe(t.f.jira.questionComments[0]!.id);
  });

  it('through evaluateEpic: a lost response leaves a single comment for the question', async () => {
    const f = makeFakes();
    f.jira.setEpic(planner());
    await f.store.saveSettings({ activeProjects: ['PW'] });
    f.llm.returns(vagueEvaluation(f.jira.epics.get(EPIC)!));
    f.jira.faults.fail('postQuestionComment', { after: true });
    expect(await evaluateEpicWith(testCore(), f, EPIC, 'event')).toEqual({ done: 'needs_answer' });
    expect(f.jira.questionComments).toHaveLength(1);
    f.clock.advance({ minutes: 5 });
    await evaluateEpicWith(testCore(), f, EPIC, 'event');
    expect(f.jira.questionComments).toHaveLength(1);
    expect(f.store.state.questions).toEqual([expect.objectContaining({ status: 'open', commentId: f.jira.questionComments[0]!.id })]);
  });

  it('does not adopt an app comment already bound to another question, nor one older than the question', async () => {
    const t = await setup();
    // An app comment with the same text from before the question, and another already bound to a closed question
    const old = t.f.jira.addComment('PW-1502', { author: ANA, body: askExperimentation.text, byApp: true, created: '2026-01-01T00:00:00.000Z' });
    const linked = t.f.jira.addComment('PW-1502', { author: ANA, body: askExperimentation.text, byApp: true });
    await t.f.store.addQuestion({ epic: EPIC, issue: 'PW-1502', test: 'experimentation', text: askExperimentation.text, status: 'closed', outcome: 'insufficient',
      askedAt: '2026-01-01T00:00:00.000Z', askedOf: ANA, commentId: linked.id });
    await publishPending(t.f, await t.read(), new Map(), LIMITS.maxAppCommentsPerIssue);
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.stored().commentId).toBe(t.f.jira.questionComments[0]!.id);
    expect([old.id, linked.id]).not.toContain(t.stored().commentId);
  });
});

describe('a question about a test already shown is not closed and created again', () => {
  it('planQuestions: if the evaluation still asks about that test, the open one stays open and no other is added', () => {
    // An evaluation stored before the verify filter: experimentation shown and still a question about it
    const ev = evaluation('needs_answer', { shown: ['experimentation'], questions: [ask('PW-1502', 'experimentation')] });
    const plan = planQuestions(ev, [question(1, 'PW-1502', 'experimentation', T0)]);
    expect(plan).toEqual({ close: [], add: [] });
  });

  it('with the input unchanged, a second pass does not create or post the question again', async () => {
    const f = makeFakes();
    f.jira.setEpic(planner());
    await f.store.saveSettings({ activeProjects: ['PW'] });
    f.jira.addComment('PW-1502', { author: ANA, body: ANSWER, created: '2026-05-15T16:12:00.000Z' });
    const live = f.jira.epics.get(EPIC)!;
    // The model marks experimentation as shown with a valid quote and still asks about it; uncertainty is missing
    f.llm.returns(says(live, 'needs_answer', {
      shown: {
        permitted_purpose: ['PW-1502', 'Whatever it takes to get under 2 min at 10k stops'],
        technological: ['PW-1501', 'local search moves, distance matrix is fine'],
        experimentation: ['PW-1502', 'Parallel local search: 2x faster but worse routes'],
      },
      questions: [askExperimentation],
    }));
    expect(await evaluateEpicWith(testCore(), f, EPIC, 'event')).toEqual({ done: 'needs_answer' });
    f.clock.advance({ minutes: 5 });
    expect(await evaluateEpicWith(testCore(), f, EPIC, 'event')).toEqual({ skipped: 'unchanged' });
    expect(f.llm.calls).toHaveLength(1);
    expect(f.jira.questionComments).toHaveLength(1);
    expect(f.store.state.questions).toHaveLength(1);
    expect(f.store.state.questions[0]).toMatchObject({ status: 'open' });
    expect(f.store.state.questions.some((q) => q.test === 'experimentation')).toBe(false);
  });
});
