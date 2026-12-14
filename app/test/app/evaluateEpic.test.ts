import { describe, expect, it } from 'vitest';
import { LIMITS, evaluateEpic, evaluateEpicWith, requestEvaluation, sweep } from '../../src/app/evaluateEpic';
import { MODELS } from '../../src/core/ai/models';
import { buildPrompt } from '../../src/core/ai/prompt';
import { ingestEvent } from '../../src/app/ingestEvent';
import { LlmError } from '../../src/ports';
import type { Deps } from '../../src/ports';
import type { EpicSnapshot, EvalReason, LedgerKind } from '../../src/core/types';
import { epicSnapshot, issueSnap, makeFakes, newComponent } from '../fakes';
import { sampleToSnapshot } from '../../src/core/sample/parcelwise';
import { ANA, LUIS } from './build';
import { ANSWER, EPIC, VAGUE, planner, proofEvaluation, says, testCore, vagueEvaluation } from './scenario';

async function setup(o: { active?: boolean; snapshot?: EpicSnapshot } = {}) {
  const f = makeFakes();
  const core = testCore();
  const s = o.snapshot ?? planner();
  f.jira.setEpic(s);
  if (o.active !== false) await f.store.saveSettings({ activeProjects: [s.projectKey] });
  const epic = s.epic.key;
  return {
    f, core, epic,
    run: (reason: EvalReason = 'event') => evaluateEpicWith(core, f, epic, reason),
    live: () => f.jira.epics.get(epic)!,
    component: () => f.store.state.components.get(epic)!,
    rows: (kind?: LedgerKind) => f.store.state.ledger.filter((r) => r.epic === epic && (kind === undefined || r.kind === kind)),
    questions: () => f.store.state.questions.filter((q) => q.epic === epic),
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

/** The model waits until release(); entered signals that the call started */
function holdModel(f: ReturnType<typeof makeFakes>) {
  const entered = deferred();
  const gate = deferred();
  const run = f.llm.run.bind(f.llm);
  let first = true;
  f.llm.run = async (req) => {
    if (first) { first = false; entered.resolve(); await gate.promise; }
    return run(req);
  };
  return { entered: entered.promise, release: gate.resolve };
}

describe('evaluateEpic: the normal path', () => {
  it('stores the quotes, the result, the evaluation and the project, and asks on the ticket', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });

    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.f.llm.calls[0]).toMatchObject({ model: 'model-primary', maxOutputTokens: LIMITS.maxOutputTokens });
    const c = t.component();
    expect(c).toMatchObject({ verdict: 'needs_answer', state: 'idle', name: 'Planner speed for 10k-stop days', lastError: null });
    expect(c.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(c.latest?.verdict).toBe('needs_answer');
    expect(t.f.store.state.evaluations).toHaveLength(1);
    expect(t.f.store.state.evaluations[0]).toMatchObject({ model: 'model-primary', reason: 'event', inputHash: c.inputHash });

    expect(t.rows('quote').map((r) => [r.issue, r.text, r.sourceId])).toEqual([
      ['PW-1502', 'Whatever it takes to get under 2 min at 10k stops', 'issue:PW-1502:description'],
      ['PW-1501', 'local search moves, distance matrix is fine', 'comment:PW-1501#1@2026-04-09T09:00:00.000Z'],
    ]);
    expect(t.rows('verdict')).toHaveLength(1);
    expect(t.rows('question').map((r) => r.issue)).toEqual(['PW-1502']);
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.f.jira.questionComments[0]).toMatchObject({ issueKey: 'PW-1502', mention: ANA });
    expect(t.questions()).toEqual([expect.objectContaining({ issue: 'PW-1502', test: 'experimentation', status: 'open', askedOf: ANA, commentId: t.f.jira.questionComments[0]!.id })]);
  });

  it('the hours read are stored, with one row per worklog', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    expect(t.f.store.state.hours.reduce((a, h) => a + h.seconds, 0) / 3600).toBe(192);
    expect(t.rows('hours')).toHaveLength(5);
  });

  // In the demo, a quote from a sample description carries its simulated author and date
  it('the sample ledger never shows an unknown author for a quote from a description', async () => {
    const s = sampleToSnapshot('eta');
    const t = await setup({ active: false, snapshot: s });
    const testset = s.issues.find((i) => i.id === 'eta-testset')!;
    t.f.llm.returns(says(s, 'needs_answer', { shown: {
      uncertainty: [s.epic.key, 'The routing vendor confirmed their map matching does not support pings more than 2 minutes apart.'],
      technological: [testset.key, 'Script for ETA error per stop and update latency.'],
    } }));
    await t.run();
    const quotes = t.rows('quote');
    expect(quotes.map((r) => [r.issue, r.author.name, r.jiraDate, r.sourceId])).toEqual([
      [testset.key, 'Lena Marsh', testset.created, `issue:eta-testset:description@${testset.created}`],
      [s.epic.key, 'Sara Whitcombe', s.epic.created, `issue:eta:description@${s.epic.created}`],
    ]);
    expect(quotes.every((r) => r.author.key.startsWith('sample:'))).toBe(true);
  });

  // Neither the question posted to Jira nor the result row carries a legal conclusion from the model
  it('a model question or reason with words of legal conclusion never reaches Jira or the ledger', async () => {
    const t = await setup();
    t.f.llm.returns({
      ...vagueEvaluation(t.live()),
      reason: 'PW-1502 qualifies for the R&D credit.',
      questions: [{ issue: 'PW-1502', test: 'experimentation', text: `In PW-1502 you wrote "${VAGUE}". Which of these attempts are eligible?` }],
    });
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.rows('verdict').map((r) => r.text)).toEqual(['Needs an answer. Proof is not complete: uncertainty, experimentation need a verified quote.']);
    expect(t.f.jira.questionComments[0]!.qs.map((q) => q.text))
      .toEqual([`In PW-1502 you wrote "${VAGUE}". Which alternatives did you try, and how did you compare them?`]);
  });
});

describe('evaluateEpic: with the production core', () => {
  it('uses the fixed primary model, the real prompt and the real verifier', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await evaluateEpic(t.f, t.epic, 'event')).toEqual({ done: 'needs_answer' });
    const expected = buildPrompt(planner(), [], LIMITS.maxInputChars);
    expect(t.f.llm.calls).toEqual([{ model: MODELS.primary, system: expected.system, user: expected.user, maxOutputTokens: LIMITS.maxOutputTokens }]);
    expect(t.f.llm.calls[0]!.user).toContain(VAGUE);
  });
});

describe('evaluateEpic: when it does not call the model', () => {
  it('paused_skips_everything', async () => {
    const t = await setup();
    t.core.paused = true;
    await requestEvaluation(t.f, t.epic, 'event', 0);
    expect(await t.run()).toEqual({ skipped: 'paused' });
    expect(t.f.llm.calls).toHaveLength(0);
    expect(t.f.jira.faults.calls).not.toContain('getEpicSnapshot');
    expect(t.component().state).toBe('idle');
    expect(await requestEvaluation(t.f, t.epic, 'event', 0)).toBe(true);   // the request was not left stuck
  });

  it('inactive_project_is_ignored_without_llm_call', async () => {
    const t = await setup({ active: false });
    await ingestEvent(t.f, { t: 'comment', issue: 'PW-1502', commentId: 'PW-1502#1', self: false });
    expect(t.f.queue.messages).toHaveLength(0);
    expect(await t.run()).toEqual({ skipped: 'out_of_scope' });
    expect(t.f.llm.calls).toHaveLength(0);
  });

  it('sample_epic_is_evaluated_in_inactive_project', async () => {
    const t = await setup({ active: false, snapshot: { ...planner(), isSample: true } });
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
  });

  it('epic_without_issues_is_skipped', async () => {
    const t = await setup({ snapshot: epicSnapshot('PW-1500', []) });
    expect(await t.run()).toEqual({ skipped: 'no_issues' });
    expect(t.f.llm.calls).toHaveLength(0);
    expect(t.component().state).toBe('idle');
  });

  it('unchanged_snapshot_skips_llm', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    await t.run();
    expect(await t.run('event')).toEqual({ skipped: 'unchanged' });   // the question the app posted does not count
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.component().state).toBe('idle');
    expect(await t.run('manual')).toEqual({ done: 'needs_answer' });  // Evaluate now does call again
    expect(t.f.llm.calls).toHaveLength(2);
  });

  it('daily_cap_sets_budget_day', async () => {
    const t = await setup();
    for (let i = 0; i < LIMITS.eval.perDay; i++) await t.f.store.reserveUsage(t.f.clock.today(), 'eval');
    expect(await t.run()).toEqual({ skipped: 'budget_day' });
    expect(t.component().state).toBe('budget_day');
    expect(t.f.llm.calls).toHaveLength(0);
  });

  it('total_cap_sets_budget_total', async () => {
    const t = await setup();
    for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) {
      for (let i = 0; i < LIMITS.eval.total / 4; i++) await t.f.store.reserveUsage(day, 'eval');
    }
    expect(await t.run()).toEqual({ skipped: 'budget_total' });
    expect(t.component().state).toBe('budget_total');
    expect(t.f.llm.calls).toHaveLength(0);
  });

  it('worklog_event_refreshes_hours_without_llm', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    t.f.jira.issue('PW-1502').worklogs.push({ id: 'w-new', author: LUIS, started: '2026-12-08T09:00:00.000Z', seconds: 7200, updated: '2026-12-08T09:00:00.000Z' });
    await ingestEvent(t.f, { t: 'worklog', issue: 'PW-1502', self: false });
    expect(t.f.queue.messages.map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: t.epic, reason: 'event' }]);
    expect(await t.run('event')).toEqual({ skipped: 'unchanged' });
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.f.store.state.hours.find((h) => h.worklogId === 'w-new')).toMatchObject({ issue: 'PW-1502', person: LUIS, seconds: 7200 });
    expect(t.rows('hours').filter((r) => r.sourceId.startsWith('worklog:w-new@'))).toHaveLength(1);
  });

  it('unreadable_hours_keep_stored_hours', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    await t.run();
    const before = structuredClone(t.f.store.state.hours);
    t.live().hoursRead = false;
    for (const i of t.live().issues) i.worklogs = [];
    await t.run('manual');
    expect(t.f.store.state.hours).toEqual(before);
  });
});

describe('evaluateEpic: when something fails', () => {
  it('failed_read_changes_nothing', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    const before = { ledger: t.f.store.state.ledger.length, latest: t.component().latest, hours: structuredClone(t.f.store.state.hours) };
    t.f.jira.faults.fail('getEpicSnapshot');
    expect(await t.run('manual')).toEqual({ failed: expect.any(String) });
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', latest: before.latest, state: 'error', lastError: expect.any(String) });
    expect(t.f.store.state.ledger).toHaveLength(before.ledger);
    expect(t.f.store.state.hours).toEqual(before.hours);
    expect(t.f.llm.calls).toHaveLength(1);
  });

  it('llm_error_keeps_previous_verdict_and_sets_error_state', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()))
      .throws(new LlmError('failed', 'timeout')).throws(new LlmError('failed', 'timeout'));
    await t.run();
    const latest = t.component().latest;
    expect(await t.run('manual')).toEqual({ failed: expect.any(String) });
    expect(t.f.llm.calls).toHaveLength(3);                     // the first one, and two attempts with the primary
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', latest, state: 'error' });
    expect(t.rows('verdict')).toHaveLength(1);
    expect(t.f.store.state.evaluations).toHaveLength(1);
  });

  it('malformed_llm_output_never_yields_proof_on_file', async () => {
    const t = await setup();
    t.f.llm.returns({ verdict: 'proof_on_file' });
    expect(await t.run()).toEqual({ failed: expect.any(String) });
    expect(t.component()).toMatchObject({ verdict: null, state: 'error' });
    expect(t.rows('verdict')).toHaveLength(0);
    expect(t.f.llm.calls).toHaveLength(1);                     // a malformed output is not paid for again
  });

  it('each_llm_attempt_reserves_usage', async () => {
    const t = await setup();
    t.f.llm.throws(new LlmError('failed', 'cut')).returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls.map((c) => c.model)).toEqual(['model-primary', 'model-primary']);
    expect((await t.f.store.usageSummary(t.f.clock.today())).evalToday).toBe(2);
  });

  it('a second attempt over the cap is not made', async () => {
    const t = await setup();
    for (let i = 0; i < LIMITS.eval.perDay - 1; i++) await t.f.store.reserveUsage(t.f.clock.today(), 'eval');
    t.f.llm.throws(new LlmError('failed', 'cut')).returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ skipped: 'budget_day' });
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.component().state).toBe('budget_day');
  });

  it('model_unavailable_uses_fallback', async () => {
    const t = await setup();
    t.core.models = { primary: 'model-primary', fallback: 'model-fallback' };
    t.f.llm.throws(new LlmError('model_unavailable', 'retired')).returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls.map((c) => c.model)).toEqual(['model-primary', 'model-fallback']);
    expect(t.f.store.state.evaluations[0]!.model).toBe('model-fallback');
  });

  it('busy_primary_uses_fallback_on_the_second_attempt', async () => {
    const t = await setup();
    t.core.models = { primary: 'model-primary', fallback: 'model-fallback' };
    t.f.llm.throws(new LlmError('busy', 'Too many requests')).returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls.map((c) => c.model)).toEqual(['model-primary', 'model-fallback']);
    expect(t.f.store.state.evaluations[0]!.model).toBe('model-fallback');
  });

  it('busy_without_fallback_repeats_the_primary', async () => {
    const t = await setup();
    t.core.models = { primary: 'model-primary', fallback: null };
    t.f.llm.throws(new LlmError('busy', 'Too many requests')).returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls.map((c) => c.model)).toEqual(['model-primary', 'model-primary']);
  });

  it('model_unavailable_without_fallback_fails_without_a_second_call', async () => {
    const t = await setup();
    t.f.llm.throws(new LlmError('model_unavailable', 'retired'));
    expect(await t.run()).toEqual({ failed: expect.any(String) });
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.component().state).toBe('error');
  });

  it('crash_after_ledger_rows_is_repeated_safely', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    t.f.store.faults.fail('addEvaluation');
    expect(await t.run()).toEqual({ failed: expect.any(String) });
    expect(t.component()).toMatchObject({ verdict: null, state: 'error' });
    const written = t.rows().length;
    expect(await t.run('event')).toEqual({ done: 'needs_answer' });
    expect(t.rows('quote')).toHaveLength(2);
    expect(t.rows('verdict')).toHaveLength(1);
    expect(t.rows().length).toBe(written + 2);                 // new: the verdict row (it goes after the evaluation) and the question
    expect(t.f.store.state.evaluations).toHaveLength(1);
  });

  it('busy_epic_is_marked_dirty_and_requeued', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    const hold = holdModel(t.f);
    const first = t.run('event');
    await hold.entered;
    expect(await t.run('event')).toEqual({ skipped: 'busy' });
    expect(t.f.store.state.dirty.has(t.epic)).toBe(true);
    hold.release();
    expect(await first).toEqual({ done: 'needs_answer' });
    expect(t.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: t.epic, reason: 'dirty' }, delaySeconds: 5, serialKey: t.epic }]);
  });

  it('a request that arrives during the evaluation stays in the queue and does not touch the result', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    const hold = holdModel(t.f);
    const first = t.run('event');
    await hold.entered;
    expect(await requestEvaluation(t.f, t.epic, 'answer', 0)).toBe(true);
    hold.release();
    expect(await first).toEqual({ done: 'needs_answer' });
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', state: 'idle' });
    expect(t.f.queue.messages.map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: t.epic, reason: 'answer' }]);
  });

  it('unlock_with_stale_token_does_not_release', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    const hold = holdModel(t.f);
    const first = t.run('event');
    await hold.entered;
    t.f.clock.advance({ minutes: LIMITS.lockMinutes + 1 });
    expect(await t.f.store.tryLockEpic(t.epic, 'someone-else', t.f.clock.now())).toBe(true);
    hold.release();
    await first;
    expect(t.f.store.state.locks.get(t.epic)?.token).toBe('someone-else');
  });

  it('a second evaluation that took the expired lock keeps it when the first one finishes', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    const gates = [deferred(), deferred()];
    const entered = [deferred(), deferred()];
    const run = t.f.llm.run.bind(t.f.llm);
    let k = 0;
    t.f.llm.run = async (req) => { const i = k++; entered[i]!.resolve(); await gates[i]!.promise; return run(req); };
    const first = t.run('manual');
    await entered[0]!.promise;
    t.f.clock.advance({ minutes: LIMITS.lockMinutes + 1 });
    const second = t.run('manual');
    await entered[1]!.promise;
    gates[0]!.resolve();
    await first;
    expect(await t.f.store.tryLockEpic(t.epic, 'third', t.f.clock.now())).toBe(false);   // the second one still holds the lock
    gates[1]!.resolve();
    await second;
    expect(t.f.store.state.locks.has(t.epic)).toBe(false);
  });

  it('crash_while_saving_questions_is_finished_on_next_pass', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    t.f.store.faults.fail('addQuestion');
    expect(await t.run()).toEqual({ failed: expect.any(String) });
    expect(t.questions()).toHaveLength(0);
    expect(await t.run('event')).toEqual({ skipped: 'unchanged' });
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.questions()).toEqual([expect.objectContaining({ status: 'open', commentId: t.f.jira.questionComments[0]!.id })]);
    expect(t.rows('question')).toHaveLength(1);
    expect(t.component().state).toBe('idle');
  });

  it('evaluate_epic_never_throws', async () => {
    const boom = new Proxy({}, { get: () => () => Promise.reject(new Error('boom')) });
    const f = makeFakes();
    const broken = { llm: boom, jira: boom, store: boom, queue: boom, graph: boom, clock: f.clock } as unknown as Deps;
    await expect(evaluateEpicWith(testCore(), broken, EPIC, 'event')).resolves.toEqual({ failed: expect.any(String) });

    const t = await setup();
    t.core.buildPrompt = () => { throw new Error('prompt bug'); };
    await expect(t.run()).resolves.toEqual({ failed: expect.any(String) });
    expect(t.component().state).toBe('error');
    expect(t.f.store.state.locks.has(t.epic)).toBe(false);
  });
});

describe('evaluateEpic: questions', () => {
  it('unrelated_comment_closes_question_as_insufficient_and_asks_again', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    t.f.clock.advance({ minutes: 10 });
    t.f.jira.addComment('PW-1502', { author: ANA, body: 'Merged, deploying tomorrow.' });
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run('event')).toEqual({ done: 'needs_answer' });
    const [first, second] = t.questions();
    expect(first).toMatchObject({ status: 'closed', outcome: 'insufficient' });
    expect(second).toMatchObject({ issue: 'PW-1502', test: 'experimentation', status: 'open' });
    expect(second!.commentId).not.toBeNull();
    expect(t.f.jira.questionComments).toHaveLength(2);
    expect(t.rows('answer').map((r) => r.text)).toEqual(['Merged, deploying tomorrow.']);
    expect(t.rows('verdict')).toHaveLength(1);                 // the result did not change: no new verdict row
  });

  it('question_is_not_reposted_while_open', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    await t.run();
    await t.run('manual');
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.questions().filter((q) => q.status === 'open')).toHaveLength(1);
    expect(t.rows('question')).toHaveLength(1);
  });

  it('rejected_question_comment_stays_visible_and_is_retried_without_llm', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    t.f.jira.faults.fail('postQuestionComment');
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.questions()).toEqual([expect.objectContaining({ status: 'open', commentId: null })]);
    expect(await t.run('event')).toEqual({ skipped: 'unchanged' });
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.f.jira.questionComments).toHaveLength(1);
    expect(t.questions()[0]!.commentId).toBe(t.f.jira.questionComments[0]!.id);
  });

  it('routine_verdict_drops_open_questions', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    t.f.llm.returns(says(t.live(), 'routine'));
    expect(await t.run('manual')).toEqual({ done: 'routine' });
    expect(t.questions()).toEqual([expect.objectContaining({ status: 'closed', outcome: 'dropped' })]);
  });

  it('fourth_app_comment_on_same_issue_is_not_posted', async () => {
    const t = await setup();
    for (let n = 0; n < LIMITS.maxAppCommentsPerIssue; n++) t.f.jira.addComment('PW-1502', { author: ANA, body: `Earlier app question ${n}`, byApp: true });
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.f.jira.questionComments).toHaveLength(0);
    expect(t.questions()).toEqual([expect.objectContaining({ status: 'open', commentId: null })]);
  });

  it('confirmed_component_losing_proof_goes_back_to_unconfirmed', async () => {
    const t = await setup();
    t.f.jira.addComment('PW-1502', { author: ANA, body: ANSWER });
    t.f.llm.returns(proofEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'proof_on_file' });
    const c = t.component();
    await t.f.store.upsertComponent({ ...c, name: 'Planner rewrite', claim: 'confirmed', confirmedBy: LUIS, confirmedAt: t.f.clock.now(), confirmedInputHash: c.inputHash });
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run('manual')).toEqual({ done: 'needs_answer' });
    expect(t.component()).toMatchObject({ claim: 'unconfirmed', name: 'Planner rewrite' });
    expect(t.rows('confirmation')).toHaveLength(1);
  });
});

describe('requestEvaluation and sweep', () => {
  it('queues only once per pending request, with the epic as the serial key', async () => {
    const t = await setup();
    expect(await requestEvaluation(t.f, t.epic, 'answer', 0)).toBe(true);
    expect(await requestEvaluation(t.f, t.epic, 'answer', 0)).toBe(false);
    expect(t.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: t.epic, reason: 'answer' }, delaySeconds: 0, serialKey: t.epic }]);
    expect(t.component().state).toBe('queued');                // the request does not write the project: markQueued creates it and leaves it in queued
  });

  it('push_failure_clears_queued', async () => {
    const t = await setup();
    await t.f.store.upsertComponent(newComponent(t.epic, { state: 'error', lastError: 'earlier' }));
    t.f.queue.faults.fail('push');
    expect(await requestEvaluation(t.f, t.epic, 'manual', 0)).toBe(false);
    expect(t.component().state).toBe('error');
    expect(await requestEvaluation(t.f, t.epic, 'manual', 0)).toBe(true);
    expect(t.f.queue.messages).toHaveLength(1);
  });

  it('sweep_requeues_stalled_epics', async () => {
    const t = await setup();
    t.f.jira.setEpic(epicSnapshot('PW-2000', [issueSnap('PW-2001')]));
    await requestEvaluation(t.f, t.epic, 'event', 20);          // the message was lost
    await t.f.store.upsertComponent(newComponent('PW-2000', { state: 'evaluating' }));   // it was left stuck
    t.f.queue.take();
    t.f.clock.advance({ minutes: 6 });
    expect(await sweep(t.f)).toBe(2);
    expect(t.f.queue.messages.map((m) => [m.msg, m.delaySeconds, m.serialKey])).toEqual([
      [{ t: 'evaluate', epic: t.epic, reason: 'dirty' }, 0, t.epic],
      [{ t: 'evaluate', epic: 'PW-2000', reason: 'dirty' }, 0, 'PW-2000'],
    ]);
    expect(t.f.store.state.components.get('PW-2000')!.state).toBe('queued');   // it leaves evaluating and the new request leaves it in queued
  });

  it('sweep moves a stuck project to idle even if it cannot queue it again', async () => {
    const t = await setup();
    await t.f.store.upsertComponent(newComponent(t.epic, { state: 'evaluating' }));
    t.f.queue.faults.fail('push');
    expect(await sweep(t.f)).toBe(0);
    expect(t.component().state).toBe('idle');
  });

  it('wiring review: if the queue fails, the epic stays marked and sweep recovers it', async () => {
    const t = await setup();
    t.f.queue.faults.fail('push');
    expect(await requestEvaluation(t.f, t.epic, 'event', 20)).toBe(false);
    expect(t.f.store.state.dirty.has(t.epic)).toBe(true);
    expect(t.f.queue.messages).toHaveLength(0);
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.f)).toBe(1);
    expect(t.f.queue.messages.map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: t.epic, reason: 'dirty' }]);
  });

  it('sweep never throws', async () => {
    const t = await setup();
    t.f.store.faults.fail('stalled');
    await expect(sweep(t.f)).resolves.toBe(0);
  });
});

describe('review findings', () => {
  it('review 3: an answer that arrives during the evaluation does not erase the new result', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    const hold = holdModel(t.f);
    const first = t.run('event');
    await hold.entered;
    // The request write is slow: it lands after the evaluation stored its result
    const reached = deferred();
    const slow = deferred();
    const upsert = t.f.store.upsertComponent.bind(t.f.store);
    t.f.store.upsertComponent = async (c) => {
      if (c.state === 'queued') { reached.resolve(); await slow.promise; }
      return upsert(c);
    };
    const request = requestEvaluation(t.f, t.epic, 'answer', 0);
    await Promise.race([reached.promise, request]);
    hold.release();
    expect(await first).toEqual({ done: 'needs_answer' });
    slow.resolve();
    expect(await request).toBe(true);
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', inputHash: expect.any(String) });
    expect(t.component().latest?.verdict).toBe('needs_answer');
    expect(t.f.queue.messages.map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: t.epic, reason: 'answer' }]);
  });

  it('review 4: if the tokens cannot be added up, the valid response is used and no other is paid for', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    t.f.store.faults.fail('addTokens');
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(1);
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', state: 'idle', lastError: expect.stringMatching(/token/i) });
  });

  it('review 5: sweep does not pay again for an epic in error', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    t.f.clock.advance({ minutes: 10 });
    t.f.jira.addComment('PW-1502', { author: ANA, body: ANSWER });
    t.f.llm.throws(new LlmError('failed', 'timeout')).throws(new LlmError('failed', 'timeout'));
    expect(await t.run('event')).toEqual({ failed: expect.any(String) });
    expect(t.questions()[0]!.status).toBe('answered');
    t.f.queue.take();
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.f)).toBe(0);
    expect(t.f.queue.messages).toHaveLength(0);
    // A new change does request it again
    await ingestEvent(t.f, { t: 'comment', issue: 'PW-1502', commentId: 'x', self: false });
    expect(t.f.queue.messages).toHaveLength(1);
  });

  it('review 6: a sample epic requested by an event is stored as sample data, with its project', async () => {
    const t = await setup({ active: false, snapshot: { ...planner(), isSample: true } });
    await ingestEvent(t.f, { t: 'comment', issue: 'PW-1502', commentId: 'x', self: false });
    expect(t.component().isSample).toBe(false);                 // markQueued does not know it is sample data
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(t.component()).toMatchObject({ isSample: true, projectKey: 'PW' });
    expect((await t.f.store.listComponents('real')).map((c) => c.epic)).toEqual([]);
  });

  it('review 6: also when the evaluation does not reach the model', async () => {
    const t = await setup({ active: false, snapshot: { ...planner(), isSample: true } });
    await ingestEvent(t.f, { t: 'comment', issue: 'PW-1502', commentId: 'x', self: false });
    for (let i = 0; i < LIMITS.eval.perDay; i++) await t.f.store.reserveUsage(t.f.clock.today(), 'eval');
    expect(await t.run()).toEqual({ skipped: 'budget_day' });
    expect(t.component()).toMatchObject({ isSample: true, projectKey: 'PW' });
  });

  it('review 6: the result is stored as sample data even if another write changed it during the evaluation', async () => {
    const t = await setup({ active: false, snapshot: { ...planner(), isSample: true } });
    t.f.llm.returns(vagueEvaluation(t.live()));
    const hold = holdModel(t.f);
    const first = t.run('event');
    await hold.entered;
    await t.f.store.upsertComponent({ ...t.component(), isSample: false });   // an old copy written by someone else
    hold.release();
    await first;
    expect(t.component()).toMatchObject({ isSample: true, verdict: 'needs_answer' });
  });

  it('review 7: a result that goes back with the same snapshot leaves its own row', async () => {
    const t = await setup();
    t.f.jira.addComment('PW-1502', { author: ANA, body: ANSWER });
    t.f.llm.returns(vagueEvaluation(t.live())).returns(proofEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    await t.run();
    await t.run('manual');
    await t.run('manual');
    expect(t.rows('verdict').map((r) => r.text.split('.')[0])).toEqual(['Needs an answer', 'Proof on file', 'Needs an answer']);
  });

  it('review 9: a routine result with all its quotes invented is a failed evaluation', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    const invented = { ...says(t.live(), 'routine'), evidence: [{ issue: 'PW-1502', text: 'we followed the vendor quickstart guide as written' }] };
    t.f.llm.returns(invented);
    expect(await t.run('manual')).toEqual({ failed: expect.any(String) });
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', state: 'error', lastError: expect.any(String) });
    expect(t.rows('verdict')).toHaveLength(1);
    expect(t.f.store.state.evaluations).toHaveLength(1);
  });

  it('review 11: a thrown value that cannot be turned into text still ends in failed', async () => {
    const t = await setup();
    t.f.jira.faults.fail('getIssueBrief', { error: Object.create(null) as Error });
    await expect(t.run()).resolves.toEqual({ failed: expect.any(String) });
    t.f.llm.returns(vagueEvaluation(t.live()));
    t.f.store.faults.fail('addEvaluation', { error: Object.create(null) as Error });
    await expect(t.run()).resolves.toEqual({ failed: expect.any(String) });
    expect(t.component().state).toBe('error');
    t.f.store.faults.fail('addEvaluation', { error: { reason: 'quota exceeded' } as unknown as Error });
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run('manual');
    expect(t.component().lastError).toContain('quota exceeded');      // a thrown object does not lose what it says
  });
});

