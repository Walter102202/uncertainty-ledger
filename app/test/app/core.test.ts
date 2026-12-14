// The core flow: vague comment → the app asks, quoting it → answer → dated ledger → "Proof on file".
import { describe, expect, it } from 'vitest';
import { answerQuestion } from '../../src/app/answerQuestion';
import { evaluateEpicWith } from '../../src/app/evaluateEpic';
import { ingestEvent } from '../../src/app/ingestEvent';
import { verifyChain } from '../../src/core/ledger/chain';
import { buildSectionG } from '../../src/core/sectiong/table';
import { DEFAULT_USER, makeFakes, makeViewer } from '../fakes';
import { ANA } from './build';
import { ANSWER, EPIC, VAGUE, planner, proofEvaluation, testCore, vagueEvaluation } from './scenario';

describe('the core flow', () => {
  it('from the vague comment to "Proof on file" in the table, with an intact ledger', async () => {
    const f = makeFakes();
    const core = testCore();
    f.jira.setEpic(planner());
    await f.store.saveSettings({ activeProjects: ['PW'] });
    const live = () => f.jira.epics.get(EPIC)!;
    const sectionG = async () => buildSectionG({
      fiscalYear: 2026, mode: 'real', components: await f.store.listComponents('real'),
      hours: await f.store.listHours(2026, 'real'), rates: await f.store.listRates(), records: await f.store.ledgerCounts(),
    });
    const vague = live().issues.find((i) => i.key === 'PW-1502')!.comments.find((c) => c.body.includes(VAGUE))!;

    // (a) the vague comment arrives as an event
    await ingestEvent(f, { t: 'comment', issue: 'PW-1502', commentId: vague.id, self: false });
    expect(f.queue.take().map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: EPIC, reason: 'event' }]);
    expect(f.store.state.components.has(EPIC)).toBe(true);

    // (b) the app evaluates and asks on the ticket, quoting the engineer's words
    f.llm.returns(vagueEvaluation(live()));
    expect(await evaluateEpicWith(core, f, EPIC, 'event')).toEqual({ done: 'needs_answer' });
    expect(f.jira.questionComments).toEqual([expect.objectContaining({ issueKey: 'PW-1502', mention: ANA })]);
    expect(f.jira.questionComments[0]!.qs[0]!.text).toContain(VAGUE);
    expect(f.store.state.ledger.filter((r) => r.kind === 'question')).toHaveLength(1);
    expect(f.store.state.components.get(EPIC)!.verdict).toBe('needs_answer');
    expect((await sectionG()).rows).toEqual([expect.objectContaining({ epic: EPIC, state: 'needs_answer' })]);

    // (c) the engineer answers from the ticket block
    f.clock.advance({ minutes: 30 });
    const { ledgerId } = await answerQuestion(f, makeViewer({ projects: ['PW'] }), { issueKey: 'PW-1502', text: ANSWER, opId: 'op-1' });
    const posted = f.jira.answerComments[0]!;
    expect(posted).toMatchObject({ issueKey: 'PW-1502', author: DEFAULT_USER, text: ANSWER });
    const answer = f.store.state.ledger.find((r) => r.id === ledgerId)!;
    expect(answer).toMatchObject({ kind: 'answer', author: DEFAULT_USER, jiraDate: posted.created, text: ANSWER });
    expect(f.queue.take().map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: EPIC, reason: 'answer' }]);

    // (d) with the answer, the model finds uncertainty and experimentation quoted
    f.llm.returns(proofEvaluation(live()));
    expect(await evaluateEpicWith(core, f, EPIC, 'answer')).toEqual({ done: 'proof_on_file' });
    expect(f.store.state.components.get(EPIC)!.verdict).toBe('proof_on_file');
    expect(f.store.state.ledger.filter((r) => r.kind === 'verdict')).toHaveLength(2);
    expect(f.store.state.questions.filter((q) => q.status !== 'closed')).toHaveLength(0);
    const fromAnswer = f.store.state.ledger.filter((r) => r.kind === 'quote' && r.sourceId === answer.sourceId);
    expect(fromAnswer.map((r) => r.author)).toEqual([DEFAULT_USER, DEFAULT_USER]);

    // (e) the ledger chain is intact
    const rows = f.store.state.ledger.filter((r) => r.epic === EPIC).sort((a, b) => a.n - b.n);
    expect(verifyChain(rows, [])).toEqual({ ok: true });

    // (f) in the table, the project goes from "Needs an answer" to "Proof on file"
    expect((await sectionG()).rows).toEqual([expect.objectContaining({ epic: EPIC, state: 'proof' })]);
  });
});
