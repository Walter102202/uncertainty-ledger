// Full review (2026-12-09): each finding, reproduced with a test before fixing it.
// The epic is the one from case 08 (scenario.ts), evaluated with the real prompt and verifier, and the doubles from test/fakes.
import { describe, expect, it } from 'vitest';
import { LIMITS, evaluateEpicWith, requestEvaluation, sweep } from '../../src/app/evaluateEpic';
import { confirmComponent, withdrawComponent } from '../../src/app/confirm';
import { confirmedAndCurrent, exportCsv, sectionGContext } from '../../src/app/freeze';
import { LlmError } from '../../src/ports';
import type { Component, EpicSnapshot, EvalReason, LedgerKind } from '../../src/core/types';
import { ANSWER, planner, proofEvaluation, testCore as evalCore, vagueEvaluation } from './scenario';
import { ANA, LUIS } from './build';
import { FIN, codeOf, world } from './world';

const FY = { mode: 'real' as const, fiscalYear: 2026 };

async function setup(o: { snapshot?: EpicSnapshot } = {}) {
  const w = world({ now: '2026-12-09T10:00:00.000Z' });
  const s = o.snapshot ?? planner();
  w.f.jira.setEpic(s);
  await w.settings({ activeProjects: [s.projectKey], financeAccountIds: [FIN.key], fiscalYear: 2026, entityName: 'Acme Corp', ein: '12-3456789', businessCode: '541511' });
  const epic = s.epic.key;
  const core = evalCore();
  const t = {
    ...w, core, epic,
    run: (reason: EvalReason = 'event') => evaluateEpicWith(core, w.d, epic, reason),
    live: () => w.f.jira.epics.get(epic)!,
    component: () => w.f.store.state.components.get(epic)!,
    rows: (kind?: LedgerKind) => w.f.store.state.ledger.filter((r) => r.epic === epic && (kind === undefined || r.kind === kind)),
    questions: () => w.f.store.state.questions.filter((q) => q.epic === epic),
    /** What would go in when freezing the year */
    frozenEpics: async () => (await sectionGContext(w.d, w.finance(), FY.mode, FY.fiscalYear)).candidate.table.rows.map((r) => r.epic),
    draft: async () => (await exportCsv(w.d, w.finance(), FY)).csv,
    /** The engineer's answer on PW-1502, the model says proof_on_file and Ana confirms it */
    async proof(o: { confirm?: boolean } = {}) {
      w.f.clock.advance({ minutes: 10 });
      w.f.jira.addComment('PW-1502', { author: ANA, body: ANSWER });
      w.f.llm.returns(proofEvaluation(t.live()));
      expect(await t.run()).toEqual({ done: 'proof_on_file' });
      if (o.confirm !== false) await confirmComponent(w.d, w.viewer(), { epic, inputHash: t.component().inputHash! });
    },
    /** An answered question the evaluation has not read yet: the epic stays on the sweep list */
    async answered() {
      w.f.llm.returns(vagueEvaluation(t.live()));
      expect(await t.run()).toEqual({ done: 'needs_answer' });
      w.f.clock.advance({ minutes: 10 });
      w.f.jira.addComment('PW-1502', { author: ANA, body: ANSWER });
    },
  };
  return t;
}

type T = Awaited<ReturnType<typeof setup>>;

/** The first project write that matches `which` is lost (the database does not store it and the call throws) */
function loseWrite(t: T, which: (c: Component) => boolean) {
  const upsert = t.f.store.upsertComponent.bind(t.f.store);
  let lose = true;
  t.f.store.upsertComponent = async (c) => {
    if (lose && which(c)) { lose = false; throw new Error('connection lost'); }
    return upsert(c);
  };
}

describe('finding 1: removing the last ticket from an epic', () => {
  it('clears the current proof and confirmation, replaces the hours and keeps the ledger', async () => {
    const t = await setup();
    await t.proof();
    expect(confirmedAndCurrent(t.component())).toBe(true);
    expect(await t.frozenEpics()).toEqual([t.epic]);
    const kept = structuredClone(t.f.store.state.ledger);

    for (const i of [...t.live().issues]) t.f.jira.moveIssue(i.key, null);
    expect(await t.run('event')).toEqual({ skipped: 'no_issues' });

    expect(t.component()).toMatchObject({ verdict: null, latest: null, inputHash: null, claim: 'unconfirmed', state: 'idle' });
    expect(confirmedAndCurrent(t.component())).toBe(false);
    expect(await t.frozenEpics()).toEqual([]);
    expect(t.f.store.state.hours.filter((h) => h.epic === t.epic)).toEqual([]);
    expect(t.f.store.state.ledger.slice(0, kept.length)).toEqual(kept);           // nothing in the ledger is deleted
    expect(t.rows('verdict').at(-1)!.text).toMatch(/no tickets/i);
    expect(t.rows('confirmation').at(-1)!.text).toMatch(/^Back to unconfirmed/);

    const n = t.rows().length;
    expect(await t.run('event')).toEqual({ skipped: 'no_issues' });
    expect(t.rows()).toHaveLength(n);                                             // repeating adds no rows
  });

  it('if it is cut off while saving the project, the next pass finishes it without repeated rows', async () => {
    const t = await setup();
    await t.proof();
    for (const i of [...t.live().issues]) t.f.jira.moveIssue(i.key, null);
    loseWrite(t, (c) => c.verdict === null && c.state === 'idle');                // the save of the empty project is lost
    expect(await t.run('event')).toEqual({ failed: expect.any(String) });
    expect(await t.run('event')).toEqual({ skipped: 'no_issues' });
    expect(t.component()).toMatchObject({ verdict: null, claim: 'unconfirmed' });
    expect(t.rows('verdict').filter((r) => /no tickets/i.test(r.text))).toHaveLength(1);
    expect(t.rows('confirmation').filter((r) => r.text.startsWith('Back to unconfirmed'))).toHaveLength(1);
  });

  it('each time the epic becomes empty it leaves its own row', async () => {
    const t = await setup();
    await t.proof({ confirm: false });
    const keys = t.live().issues.map((i) => i.key);
    for (const k of keys) t.f.jira.moveIssue(k, null);
    await t.run('event');
    for (const k of keys) t.f.jira.moveIssue(k, t.epic);
    t.f.llm.returns(proofEvaluation(t.live()));
    expect(await t.run('event')).toEqual({ done: 'proof_on_file' });
    for (const k of keys) t.f.jira.moveIssue(k, null);
    await t.run('event');
    expect(t.rows('verdict').map((r) => (/no tickets/i.test(r.text) ? 'empty' : r.text.split('.')[0]))).toEqual(['Proof on file', 'empty', 'Proof on file', 'empty']);
  });
});

describe('finding 2: a re-evaluation that fails', () => {
  async function changedProof() {
    const t = await setup();
    await t.proof();
    expect(await t.draft()).toContain('Proof on file');
    t.f.clock.advance({ minutes: 10 });
    const answer = t.f.jira.issue('PW-1502').comments.find((c) => c.body === ANSWER)!;
    t.f.jira.editComment('PW-1502', answer.id, 'Tried 3 approaches, will write it up later.', ANA);   // the key sentence is removed
    return t;
  }

  it('because of the model, keeps the earlier proof out of the freeze, the confirmation and the draft', async () => {
    const t = await changedProof();
    const h1 = t.component().inputHash!;
    t.f.llm.throws(new LlmError('failed', 'timeout')).throws(new LlmError('failed', 'timeout'));
    expect(await t.run('event')).toEqual({ failed: expect.any(String) });
    expect(t.component()).toMatchObject({ verdict: 'proof_on_file', claim: 'confirmed', state: 'error' });   // the last result is still shown
    expect(confirmedAndCurrent(t.component())).toBe(false);
    expect(await t.frozenEpics()).toEqual([]);
    expect(await codeOf(confirmComponent(t.d, t.viewer({ person: LUIS }), { epic: t.epic, inputHash: h1 }))).toBe('STALE');
    expect(await t.draft()).not.toContain('Proof on file');
  });

  it('because of the daily limit too', async () => {
    const t = await changedProof();
    for (let i = 0; i < LIMITS.eval.perDay; i++) await t.f.store.reserveUsage(t.f.clock.today(), 'eval');
    expect(await t.run('event')).toEqual({ skipped: 'budget_day' });
    expect(confirmedAndCurrent(t.component())).toBe(false);
    expect(await t.frozenEpics()).toEqual([]);
  });

  it('an Evaluate now that fails with nothing changed does not touch the current proof', async () => {
    const t = await setup();
    await t.proof();
    t.f.llm.throws(new LlmError('failed', 'timeout')).throws(new LlmError('failed', 'timeout'));
    expect(await t.run('manual')).toEqual({ failed: expect.any(String) });
    expect(confirmedAndCurrent(t.component())).toBe(true);
  });
});

describe('finding 3: an evaluation cut off halfway through saving', () => {
  /** The final project save, the one that carries the result, is lost once */
  const loseFinalWrite = (t: T) => loseWrite(t, (c) => c.latest !== null && c.state === 'idle');

  it('the next pass finishes it without paying for the model again or repeating the evaluation or the result row', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    loseFinalWrite(t);
    expect(await t.run()).toEqual({ failed: expect.any(String) });
    expect(t.f.store.state.evaluations).toHaveLength(1);
    expect(t.rows('verdict')).toHaveLength(1);

    expect(await t.run('event')).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(1);
    expect((await t.f.store.usageSummary(t.f.clock.today())).evalToday).toBe(1);
    expect(t.f.store.state.evaluations).toHaveLength(1);
    expect(t.rows('verdict')).toHaveLength(1);
    expect(t.component()).toMatchObject({ verdict: 'needs_answer', state: 'idle', inputHash: t.f.store.state.evaluations[0]!.inputHash });
    expect(t.questions()).toHaveLength(1);
  });

  it('a confirmation that loses its proof leaves a single back-to-unconfirmed row', async () => {
    const t = await setup();
    await t.proof();
    t.f.clock.advance({ minutes: 10 });
    t.f.jira.addComment('PW-1502', { author: LUIS, body: 'Reverted the planner change.' });
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    loseFinalWrite(t);
    expect(await t.run('event')).toEqual({ failed: expect.any(String) });
    expect(await t.run('event')).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(2);                                         // the one for the proof and a single one for this
    expect(t.rows('confirmation').filter((r) => r.text.startsWith('Back to unconfirmed'))).toHaveLength(1);
    expect(t.rows('verdict').map((r) => r.text.split('.')[0])).toEqual(['Proof on file', 'Needs an answer']);
    expect(t.component()).toMatchObject({ claim: 'unconfirmed', verdict: 'needs_answer' });
  });

  it('an epic that returns to an already evaluated text is evaluated again and leaves its row', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live()));
    await t.run();
    t.f.clock.advance({ minutes: 10 });
    const c = t.f.jira.addComment('PW-1502', { author: ANA, body: ANSWER });
    t.f.llm.returns(proofEvaluation(t.live()));
    expect(await t.run('event')).toEqual({ done: 'proof_on_file' });
    t.f.jira.deleteComment('PW-1502', c.id);
    t.f.llm.returns(vagueEvaluation(t.live()));
    expect(await t.run('event')).toEqual({ done: 'needs_answer' });
    t.f.jira.issue('PW-1502').comments.push(c);
    t.f.llm.returns(proofEvaluation(t.live()));
    expect(await t.run('event')).toEqual({ done: 'proof_on_file' });
    expect(t.f.llm.calls).toHaveLength(4);
    expect(t.rows('verdict').map((r) => r.text.split('.')[0])).toEqual(['Needs an answer', 'Proof on file', 'Needs an answer', 'Proof on file']);
  });

  it('a result left unsaved is not used after the epic became empty', async () => {
    const t = await setup();
    await t.proof({ confirm: false });
    t.f.clock.advance({ minutes: 10 });
    t.f.jira.addComment('PW-1502', { author: LUIS, body: 'Reverted the planner change.' });
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    loseFinalWrite(t);
    expect(await t.run('event')).toEqual({ failed: expect.any(String) });
    const keys = t.live().issues.map((i) => i.key);
    for (const k of keys) t.f.jira.moveIssue(k, null);
    expect(await t.run('event')).toEqual({ skipped: 'no_issues' });
    for (const k of keys) t.f.jira.moveIssue(k, t.epic);                         // the same input that was cut off comes back
    expect(await t.run('event')).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(3);                                         // it is evaluated again: what came before the empty state is not resumed
    expect(t.rows('verdict').map((r) => (/no tickets/i.test(r.text) ? 'empty' : r.text.split('.')[0]))).toEqual(['Proof on file', 'Needs an answer', 'empty', 'Needs an answer']);
  });
});

describe('finding 4: confirming or withdrawing when saving the project is cut off', () => {
  it('retrying the confirmation leaves a single row', async () => {
    const t = await setup();
    await t.proof({ confirm: false });
    const a = { epic: t.epic, inputHash: t.component().inputHash! };
    t.f.store.faults.fail('upsertComponent');
    expect(await codeOf(confirmComponent(t.d, t.viewer(), a))).not.toBeNull();
    expect(t.rows('confirmation')).toHaveLength(1);
    expect(await confirmComponent(t.d, t.viewer(), a)).toEqual({ ok: true });
    expect(t.rows('confirmation')).toHaveLength(1);
    expect(t.component()).toMatchObject({ claim: 'confirmed', confirmedBy: ANA, confirmedInputHash: a.inputHash });
  });

  it('retrying the withdrawal leaves a single row', async () => {
    const t = await setup();
    await t.proof();
    t.f.store.faults.fail('upsertComponent');
    expect(await codeOf(withdrawComponent(t.d, t.viewer(), { epic: t.epic, reason: 'Customer-funded work' }))).not.toBeNull();
    expect(await withdrawComponent(t.d, t.viewer(), { epic: t.epic, reason: 'Customer-funded work' })).toEqual({ ok: true });
    expect(t.rows('confirmation').map((r) => r.text.slice(0, 9))).toEqual(['Confirmed', 'Withdrawn']);
    expect(t.component()).toMatchObject({ claim: 'withdrawn', withdrawnReason: 'Customer-funded work' });
  });

  it('confirming, withdrawing, confirming again and withdrawing again still leaves every row', async () => {
    const t = await setup();
    await t.proof();
    await withdrawComponent(t.d, t.viewer(), { epic: t.epic, reason: 'Customer-funded work' });
    await confirmComponent(t.d, t.viewer(), { epic: t.epic, inputHash: t.component().inputHash! });
    await withdrawComponent(t.d, t.viewer(), { epic: t.epic, reason: 'Customer-funded work' });
    expect(t.rows('confirmation').map((r) => r.text.slice(0, 9))).toEqual(['Confirmed', 'Withdrawn', 'Confirmed', 'Withdrawn']);
  });
});

describe('finding 5: sweep and work that cannot move forward', () => {
  it('does not request again an epic stopped by the total limit', async () => {
    const t = await setup();
    await t.answered();
    for (const day of ['2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04']) {
      for (let i = 0; i < LIMITS.eval.total / 4; i++) await t.f.store.reserveUsage(day, 'eval');
    }
    expect(await t.run('event')).toEqual({ skipped: 'budget_total' });
    expect(t.questions().some((q) => q.status === 'answered')).toBe(true);
    for (const _ of [1, 2]) {
      t.f.clock.advance({ hours: 1 });
      expect(await sweep(t.d)).toBe(0);
    }
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('requests again an epic stopped by the daily limit only after the UTC day changes', async () => {
    const t = await setup();
    await t.answered();
    for (let i = 0; i < LIMITS.eval.perDay; i++) await t.f.store.reserveUsage(t.f.clock.today(), 'eval');
    expect(await t.run('event')).toEqual({ skipped: 'budget_day' });
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.d)).toBe(0);
    t.f.clock.set(`${t.f.clock.today()}T23:30:00.000Z`);
    expect(await sweep(t.d)).toBe(0);
    t.f.clock.advance({ hours: 1 });                                               // it is now the next day
    expect(await sweep(t.d)).toBe(1);
    expect(t.f.queue.messages.map((m) => m.msg)).toEqual([{ t: 'evaluate', epic: t.epic, reason: 'dirty' }]);
  });

  it('an epic whose project was deactivated stops being requested every hour', async () => {
    const t = await setup();
    await t.question({ status: 'answered' });
    await t.settings({ activeProjects: [] });
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.d)).toBe(1);                                              // sweep does not know about scope: the evaluation checks it
    t.f.queue.take();
    expect(await t.run('dirty')).toEqual({ skipped: 'out_of_scope' });
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.d)).toBe(0);
  });

  it('also if it was left marked dirty', async () => {
    const t = await setup();
    t.f.queue.faults.fail('push');
    expect(await requestEvaluation(t.d, t.epic, 'event', 20)).toBe(false);          // it stays marked for sweep
    await t.settings({ activeProjects: [] });
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.d)).toBe(1);
    t.f.queue.take();
    expect(await t.run('dirty')).toEqual({ skipped: 'out_of_scope' });
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.d)).toBe(0);
  });

  it('an epic left with no tickets stops being requested every hour', async () => {
    const t = await setup();
    for (const i of [...t.live().issues]) t.f.jira.moveIssue(i.key, null);
    await t.question({ status: 'answered' });
    expect(await t.run('event')).toEqual({ skipped: 'no_issues' });
    t.f.clock.advance({ hours: 1 });
    expect(await sweep(t.d)).toBe(0);
  });
});

describe('an Evaluate now click delivered twice', () => {
  const click = (t: T, requestId: string) => evaluateEpicWith(t.core, t.d, t.epic, 'manual', requestId);

  it('pays for the model only once', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    expect(await t.run()).toEqual({ done: 'needs_answer' });
    expect(await click(t, 'req-1')).toEqual({ done: 'needs_answer' });
    expect(await click(t, 'req-1')).toEqual({ skipped: 'unchanged' });
    expect(t.f.llm.calls).toHaveLength(2);
    expect(t.component().state).toBe('idle');
  });

  it('another click does call the model again', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    expect(await click(t, 'req-1')).toEqual({ done: 'needs_answer' });
    expect(await click(t, 'req-2')).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(2);
  });

  it('if the first delivery paid and was cut off while saving, the second one finishes it without paying', async () => {
    const t = await setup();
    t.f.llm.returns(vagueEvaluation(t.live())).returns(vagueEvaluation(t.live()));
    await t.run();
    loseWrite(t, (c) => c.latest !== null && c.state === 'idle');
    expect(await click(t, 'req-1')).toEqual({ failed: expect.any(String) });
    expect(await click(t, 'req-1')).toEqual({ done: 'needs_answer' });
    expect(t.f.llm.calls).toHaveLength(2);
    expect(t.f.store.state.evaluations).toHaveLength(2);
    expect(t.component()).toMatchObject({ state: 'idle', lastError: null });
  });

  it('if the first delivery never got a response from the model, the second one calls it', async () => {
    const t = await setup();
    t.f.llm.throws(new LlmError('failed', 'timeout')).throws(new LlmError('failed', 'timeout')).returns(vagueEvaluation(t.live()));
    expect(await click(t, 'req-1')).toEqual({ failed: expect.any(String) });
    expect(await click(t, 'req-1')).toEqual({ done: 'needs_answer' });
  });

  it('a model response that could not be verified is not paid for again with the same click either', async () => {
    const t = await setup();
    t.f.llm.returns({ verdict: 'proof_on_file' }).returns(vagueEvaluation(t.live()));
    expect(await click(t, 'req-1')).toEqual({ failed: expect.any(String) });
    expect(await click(t, 'req-1')).toEqual({ skipped: 'unchanged' });
    expect(t.f.llm.calls).toHaveLength(1);
  });
});
