// Evaluate an epic. Called by the queue consumer: it never throws, and every exit leaves
// the project in a final state (idle, error or the limit's state), never in queued or evaluating.
// Only evaluateEpic writes the project, and with the lock held: a new request does not touch it (it marks it in the store).
import { LlmError } from '../ports';
import type { Deps } from '../ports';
import { snapshotHash } from '../core/ai/hash';
import { EVALUATION_PAUSED, MODELS } from '../core/ai/models';
import { buildPrompt } from '../core/ai/prompt';
import { verifyEvaluation } from '../core/ai/verify';
import type { Component, EpicSnapshot, EvalReason, Evaluation, IssueBrief, LedgerInput, LinkedItem, Quote, Verdict } from '../core/types';
import { APP_AUTHOR, UNKNOWN_AUTHOR, capture } from './capture';
import { applyQuestions, publishPending } from './questions';

export const LIMITS = {
  eval: { perDay: 30, total: 100 }, diag: { perDay: 300, total: 900 }, selftest: { perDay: 3, total: 5 },
  maxInputChars: 120_000, maxOutputTokens: 4000, maxAppCommentsPerIssue: 3, lockMinutes: 16, eventDelaySeconds: 20, maxAnswerChars: 5000,
};

export type EvalOutcome =
  | { done: Verdict }
  | { skipped: 'out_of_scope' | 'busy' | 'unchanged' | 'budget_day' | 'budget_total' | 'no_issues' | 'paused' }
  | { failed: string };

/** What evaluateEpic uses from the AI core: the fixed models, the pause, the prompt and the quote verifier */
export interface EvalCore {
  models: { primary: string; fallback: string | null };
  paused: boolean;
  buildPrompt(s: EpicSnapshot, links: LinkedItem[], maxChars: number): { system: string; user: string; truncated: boolean };
  verifyEvaluation(args: unknown, s: EpicSnapshot): Evaluation;
}

/** A result that rests on quotes (routine or proof_on_file) and has none left: all were invented. It is not shown */
export const INVENTED_QUOTES = 'The model quoted text that is not in the tickets.';
export function onlyInventedQuotes(ev: Evaluation): boolean {
  return (ev.verdict === 'routine' || ev.verdict === 'proof_on_file') && ev.evidence.length === 0 && ev.dropped.length > 0;
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  proof_on_file: 'Proof on file', routine: 'Routine: not claimed', needs_answer: 'Needs an answer',
};

type FinalState = 'idle' | 'error' | 'budget_day' | 'budget_total';
/** Text of any thrown value. Never throws, even if the value cannot be turned into text */
export function message(e: unknown): string {
  try {
    if (e instanceof Error && typeof e.message === 'string' && e.message) return e.message;
    const text = typeof e === 'string' ? e : JSON.stringify(e);
    return text || 'Unknown error';
  } catch {
    return 'Unknown error';
  }
}
const day = (now: string): string => now.slice(0, 10);

/** In scope if it is a sample epic or if its Jira project is enabled */
export async function inScope(d: Deps, b: IssueBrief): Promise<boolean> {
  if (b.isSample) return true;
  return (await d.store.getSettings()).activeProjects.includes(b.projectKey);
}

/** New project with the default values: the key as its name, 49(d) type `All Others`, no result */
function blankComponent(epic: string, projectKey: string, isSample: boolean): Component {
  return {
    epic, projectKey, name: epic, isSample, type49d: 'All Others', software49e: null,
    verdict: null, latest: null, inputHash: null, truncated: false,
    claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    state: 'idle', lastError: null,
  };
}

async function patchComponent(d: Deps, epic: string, patch: Partial<Component>): Promise<void> {
  const c = await d.store.getComponent(epic);
  if (c) await d.store.upsertComponent({ ...c, ...patch });
}

/** Sets to idle a project left in queued or evaluating. Does not overwrite an error or a limit */
async function settle(d: Deps, epic: string): Promise<void> {
  const c = await d.store.getComponent(epic);
  if (c && (c.state === 'queued' || c.state === 'evaluating')) await d.store.upsertComponent({ ...c, state: 'idle' });
}

/** queued: it was queued. pending: a request was already pending, and it will read the newest state. failed: it could not be queued (left marked dirty) */
export type RequestStatus = 'queued' | 'pending' | 'failed';

/**
 * Requests an evaluation of the epic through the queue, serial per epic. Does not write the project: a copy read before
 * a running evaluation finishes would erase its result. The pending request is marked in the store (markQueued).
 */
export async function requestEvaluationStatus(d: Deps, epicKey: string, reason: EvalReason, delaySeconds: number, requestId?: string): Promise<RequestStatus> {
  if (!(await d.store.markQueued(epicKey, d.clock.now()))) return 'pending';
  try {
    await d.queue.push({ t: 'evaluate', epic: epicKey, reason, ...(requestId !== undefined ? { requestId } : {}) }, { delaySeconds, serialKey: epicKey });
    return 'queued';
  } catch {
    await d.store.clearQueued(epicKey);
    // Left marked: sweep requests it again on its pass, even if no other event arrives
    try { await d.store.markDirty(epicKey); } catch { /* with no mark, the next event recovers it */ }
    return 'failed';
  }
}

/** True if it queued. False if a request was already pending or it could not be queued */
export async function requestEvaluation(d: Deps, epicKey: string, reason: EvalReason, delaySeconds: number): Promise<boolean> {
  return (await requestEvaluationStatus(d, epicKey, reason, delaySeconds)) === 'queued';
}

/**
 * Recovers lost requests: each stalled epic goes back to idle and is requested again. Never throws.
 * An epic in error is not requested again on its own: it would pay for the model every hour. It comes back with an event, an answer or `Try again`.
 * One stopped by a limit is not either while the limit is still reached: the daily one waits for the UTC day to change, and the
 * total one for a new version to raise it. If usage cannot be read, it waits for the next pass.
 */
export async function sweep(d: Deps): Promise<number> {
  let requested = 0;
  let spent: Promise<boolean> | null = null;
  const budgetSpent = (): Promise<boolean> => (spent ??= d.store.usageSummary(day(d.clock.now()))
    .then((u) => u.evalTotal >= LIMITS.eval.total || u.evalToday >= LIMITS.eval.perDay, () => true));
  try {
    for (const epic of await d.store.stalled(d.clock.now())) {
      try {
        const state = (await d.store.getComponent(epic))?.state;
        if (state === 'error') continue;
        if ((state === 'budget_day' || state === 'budget_total') && (await budgetSpent())) continue;
        await settle(d, epic);
        if (await requestEvaluation(d, epic, 'dirty', 0)) requested++;
      } catch { /* the next pass tries again */ }
    }
  } catch { /* no list, nothing to do */ }
  return requested;
}

type Attempt =
  | { args: unknown; model: string; inputTokens: number; outputTokens: number; accountingError: string | null }
  | { budget: 'budget_day' | 'budget_total' };

/**
 * Up to two attempts, each with its own reservation. model_unavailable and busy (the model is rate limited) switch to the fallback,
 * which has its own limit; any other error retries the primary
 */
async function callModel(core: EvalCore, d: Deps, prompt: { system: string; user: string }): Promise<Attempt> {
  let model = core.models.primary;
  for (let attempt = 1; ; attempt++) {
    const reserved = await d.store.reserveUsage(day(d.clock.now()), 'eval');
    if (reserved !== 'ok') return { budget: reserved === 'day' ? 'budget_day' : 'budget_total' };
    let r: Awaited<ReturnType<Deps['llm']['run']>>;
    try {
      r = await d.llm.run({ model, system: prompt.system, user: prompt.user, maxOutputTokens: LIMITS.maxOutputTokens });
    } catch (e) {
      const unavailable = e instanceof LlmError && e.kind === 'model_unavailable';
      const busy = e instanceof LlmError && e.kind === 'busy';
      if (attempt === 2 || (unavailable && !core.models.fallback)) throw e;
      if ((unavailable || busy) && core.models.fallback) model = core.models.fallback;
      continue;
    }
    // A failure to count tokens does not discard a response already paid for
    let accountingError: string | null = null;
    try {
      await d.store.addTokens(day(d.clock.now()), r.inputTokens, r.outputTokens);
    } catch (e) {
      accountingError = `Could not record token usage: ${message(e)}`;
    }
    return { ...r, model, accountingError };
  }
}

/**
 * A result already paid for and verified, stored before writing anything else. If the pass stops halfway through saving,
 * the next one that reads the same input finishes with this: it does not pay for the model again nor repeat the evaluation
 * (evaluationId) or the rows that name it. One per epic, because the lock does not let two passes run at once;
 * it is cleared when the project is saved, so an epic that goes back to an already evaluated text is evaluated again.
 */
interface Paid {
  inputHash: string; ev: Evaluation; model: string; inputTokens: number; outputTokens: number;
  truncated: boolean; accountingError: string | null; reason: EvalReason; evaluationId: number | null;
}
const pendingKey = (epicKey: string): string => `evaluation:${epicKey}`;

/** The paid result left unsaved for exactly this input, if there is one */
async function pendingFor(d: Deps, epicKey: string, inputHash: string): Promise<Paid | null> {
  const r = await d.store.reserveOp(pendingKey(epicKey));
  if (r.fresh || r.result === null || typeof r.result !== 'object') return null;
  const p = r.result as Partial<Paid>;
  return p.inputHash === inputHash && p.ev !== undefined ? p as Paid : null;
}

/**
 * The epic left the scope: clear the marks that would make sweep request it every hour. The dirty mark is consumed
 * by taking and releasing the lock (if someone holds it, they consume it on release). An answered question goes back to open:
 * if the epic comes back into scope, capture marks it answered again with the same comment.
 */
async function forgetPending(d: Deps, epicKey: string): Promise<void> {
  const token = `scope:${d.clock.newId()}`;
  if (await d.store.tryLockEpic(epicKey, token, d.clock.now())) await d.store.unlockEpic(epicKey, token);
  for (const q of await d.store.questions({ epic: epicKey, status: 'answered' })) await d.store.updateQuestion(q.id, { status: 'open' });
}

const NO_ISSUES_TEXT = 'No result: the epic has no tickets, so the earlier result no longer applies.';
const EMPTY = 'verdict:empty:';

/**
 * The epic has no tickets left: the last result no longer holds. It is left with no result, no fingerprint and unconfirmed,
 * with a row that says so (and another if it was confirmed); its questions no longer apply. Nothing in the ledger is deleted.
 * Both rows name the last verdict row they replace: if it stops before saving the project, the next
 * pass writes the same ones and they are not repeated; if the epic is empty again after another result, it leaves new rows.
 */
async function clearResult(d: Deps, epicKey: string, now: string): Promise<void> {
  for (const q of await d.store.questions({ epic: epicKey })) {
    if (q.status !== 'closed') await d.store.updateQuestion(q.id, { status: 'closed', outcome: 'dropped' });
  }
  const c = (await d.store.getComponent(epicKey))!;
  if (c.verdict === null && c.latest === null && c.inputHash === null && c.claim !== 'confirmed') return;
  // A paid result that was not fully saved no longer belongs to this epic
  await d.store.finishOp(pendingKey(epicKey), null);
  const last = (await d.store.findLedger({ epic: epicKey, kind: 'verdict', limit: 1 }))[0] ?? null;
  const written = last !== null && last.sourceId.startsWith(EMPTY);
  const replaced = written ? last.supersedes : last?.id ?? null;
  if (c.claim === 'confirmed') {
    await d.store.appendLedger({
      epic: epicKey, issue: epicKey, kind: 'confirmation', text: 'Back to unconfirmed: the epic has no tickets.',
      author: APP_AUTHOR, jiraDate: null, sourceId: `unconfirm:empty:${replaced ?? 'none'}`, supersedes: null,
    }, now);
  }
  if (!written && c.verdict !== null) {
    await d.store.appendLedger({
      epic: epicKey, issue: epicKey, kind: 'verdict', text: NO_ISSUES_TEXT, author: APP_AUTHOR,
      jiraDate: null, sourceId: `${EMPTY}${replaced ?? 'none'}`, supersedes: replaced,
    }, now);
  }
  await d.store.upsertComponent({
    ...c, verdict: null, latest: null, inputHash: null, truncated: false, state: 'idle',
    claim: c.claim === 'confirmed' ? 'unconfirmed' : c.claim,
  });
}

/** One quote row per valid quote, without repeating the same sentence from the same source */
function quoteRows(epic: string, ev: Evaluation): LedgerInput[] {
  const quotes: Quote[] = [...ev.evidence, ...Object.values(ev.tests).map((t) => t.quote), ...ev.infoSought].filter((q): q is Quote => q !== null);
  const seen = new Set<string>();
  const rows: LedgerInput[] = [];
  for (const q of quotes) {
    const key = JSON.stringify([q.issue, q.source.id, q.text]);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ epic, issue: q.issue, kind: 'quote', text: q.text, author: q.source.author ?? UNKNOWN_AUTHOR, jiraDate: q.source.date, sourceId: q.source.id, supersedes: null });
  }
  return rows;
}

async function run(core: EvalCore, d: Deps, epicKey: string, reason: EvalReason, token: string, requestId: string | undefined): Promise<EvalOutcome> {
  // 1. pause and scope
  if (core.paused) {
    await d.store.clearQueued(epicKey);
    await settle(d, epicKey);
    return { skipped: 'paused' };
  }
  const brief = await d.jira.getIssueBrief(epicKey, 'app');
  if (!brief || brief.epicKey !== epicKey || !(await inScope(d, brief))) {
    await d.store.clearQueued(epicKey);
    await settle(d, epicKey);
    try { await forgetPending(d, epicKey); } catch { /* the next pass tries again */ }
    return { skipped: 'out_of_scope' };
  }

  // 2. lock
  if (!(await d.store.tryLockEpic(epicKey, token, d.clock.now()))) {
    await d.store.markDirty(epicKey);
    await d.store.clearQueued(epicKey);   // so whoever holds the lock can queue it again on release
    return { skipped: 'busy' };
  }
  let finalState: FinalState = 'error';
  let lastError: string | null = null;
  try {
    // markQueued creates the project without knowing whether it is sample data: every write here corrects it with what Jira says
    const existing = await d.store.getComponent(epicKey);
    await d.store.upsertComponent({
      ...(existing ?? blankComponent(epicKey, brief.projectKey, brief.isSample)),
      isSample: brief.isSample, projectKey: brief.projectKey, state: 'evaluating',
    });

    // 3. full read
    let s: EpicSnapshot;
    try {
      s = await d.jira.getEpicSnapshot(epicKey);
    } catch (e) {
      lastError = `Could not read the epic: ${message(e)}`;
      return { failed: lastError };
    }
    const now = d.clock.now();
    if (s.issues.length === 0) {
      // No tickets: the stored hours become only the epic's own, and the earlier result no longer applies
      await capture(d, s, now);
      await clearResult(d, epicKey, now);
      finalState = 'idle';
      return { skipped: 'no_issues' };
    }

    // 4. capture without the model, and the questions left unposted
    const posted = new Map<string, number>();
    await capture(d, s, now);
    await publishPending(d, s, posted, LIMITS.maxAppCommentsPerIssue);

    // 5. did anything the AI reads change?
    const links = await d.store.getLinks(epicKey);
    const inputHash = snapshotHash(s, links);
    const before = (await d.store.getComponent(epicKey))!;
    // An Evaluate now click carries its requestId: if that click already got a model response, another delivery of the same
    // message does not pay again. If it did not (failure, limit, stop before saving), it goes on and resumes what was paid (step 6)
    const click = reason === 'manual' && requestId ? `evalreq:${requestId}` : null;
    if (click !== null) {
      const r = await d.store.reserveOp(click);
      if (!r.fresh && r.result !== null) { finalState = 'idle'; return { skipped: 'unchanged' }; }
    }
    const clickAnswered = async (): Promise<void> => {
      if (click !== null) try { await d.store.finishOp(click, { done: true }); } catch { /* another delivery tries again */ }
    };
    if (reason !== 'manual' && before.inputHash === inputHash) {
      // Finishes what an earlier pass may have left half done in step 9. With no changes, it does nothing
      if (before.latest) await applyQuestions(d, s, before.latest, inputHash, now, posted, LIMITS.maxAppCommentsPerIssue);
      finalState = 'idle';
      return { skipped: 'unchanged' };
    }

    // 6. did an earlier pass already pay for and verify this same input, and stop while saving? Finish with that result
    let paid = await pendingFor(d, epicKey, inputHash);
    if (paid === null) {
      // What the AI reads changed: until an evaluation verifies it, the earlier result cannot be confirmed or frozen
      if (before.inputHash !== null && before.inputHash !== inputHash) await d.store.upsertComponent({ ...before, inputHash: null });

      // 7. spending limit and model
      const prompt = core.buildPrompt(s, links, LIMITS.maxInputChars);
      let attempt: Attempt;
      try {
        attempt = await callModel(core, d, prompt);
      } catch (e) {
        lastError = `Could not evaluate: ${message(e)}`;
        return { failed: lastError };
      }
      if ('budget' in attempt) { finalState = attempt.budget; return { skipped: attempt.budget }; }
      let verified: Evaluation;
      try {
        verified = core.verifyEvaluation(attempt.args, s);
      } catch (e) {
        lastError = `The model's answer was not valid: ${message(e)}`;
        await clickAnswered();
        return { failed: lastError };
      }
      // A result that rests on quotes and has none left: all were invented
      if (onlyInventedQuotes(verified)) {
        lastError = INVENTED_QUOTES;
        await clickAnswered();
        return { failed: lastError };
      }
      paid = {
        inputHash, ev: verified, model: attempt.model, inputTokens: attempt.inputTokens, outputTokens: attempt.outputTokens,
        truncated: prompt.truncated, accountingError: attempt.accountingError, reason, evaluationId: null,
      };
      await d.store.finishOp(pendingKey(epicKey), paid);
    }
    const ev = paid.ev;

    // 8. first the quotes and the evaluation; then the rows that name it; last the project
    const current = (await d.store.getComponent(epicKey))!;
    for (const r of quoteRows(epicKey, ev)) await d.store.appendLedger(r, now);
    let evaluationId = paid.evaluationId;
    if (evaluationId === null) {
      evaluationId = await d.store.addEvaluation({
        epic: epicKey, at: now, model: paid.model, reason: paid.reason, inputHash, evaluation: ev, inputTokens: paid.inputTokens, outputTokens: paid.outputTokens,
      });
      await d.store.finishOp(pendingKey(epicKey), { ...paid, evaluationId });
    }
    if (current.verdict !== ev.verdict) {
      await d.store.appendLedger({
        epic: epicKey, issue: epicKey, kind: 'verdict', text: `${VERDICT_LABEL[ev.verdict]}. ${ev.reason}`, author: APP_AUTHOR,
        jiraDate: null, sourceId: `verdict:${evaluationId}`, supersedes: null,
      }, now);
    }
    const lostProof = current.claim === 'confirmed' && ev.verdict !== 'proof_on_file';
    if (lostProof) {
      await d.store.appendLedger({
        epic: epicKey, issue: epicKey, kind: 'confirmation', text: `Back to unconfirmed: the latest result is ${VERDICT_LABEL[ev.verdict]}.`,
        author: APP_AUTHOR, jiraDate: null, sourceId: `unconfirm:${evaluationId}`, supersedes: null,
      }, now);
    }
    const latest = (await d.store.getComponent(epicKey))!;
    await d.store.upsertComponent({
      ...latest,
      name: latest.confirmedBy === null ? s.epic.summary : latest.name,
      isSample: s.isSample, projectKey: s.projectKey,
      verdict: ev.verdict, latest: ev, inputHash, truncated: paid.truncated, state: 'idle', lastError: paid.accountingError,
      claim: lostProof ? 'unconfirmed' : latest.claim,
    });
    // Already saved. If it cannot be cleared, a pass with this same input applies it again the same way, with no new rows
    try { await d.store.finishOp(pendingKey(epicKey), null); } catch { /* see above */ }
    await clickAnswered();

    // 9. questions: close, add and post. On new links, the question can refine the open one
    await applyQuestions(d, s, ev, inputHash, now, posted, LIMITS.maxAppCommentsPerIssue, { replaceOpen: reason === 'links' });
    finalState = 'idle';
    return { done: ev.verdict };
  } catch (e) {
    lastError = message(e);
    return { failed: lastError };
  } finally {
    // 10. final state and lock. If someone requested an evaluation meanwhile, it is queued again
    try {
      if (finalState === 'error') await patchComponent(d, epicKey, { state: 'error', lastError });
      else if (finalState !== 'idle') await patchComponent(d, epicKey, { state: finalState });
      else await settle(d, epicKey);
    } catch { /* sweep recovers it */ }
    try {
      const { dirty } = await d.store.unlockEpic(epicKey, token);
      if (dirty) await requestEvaluation(d, epicKey, 'dirty', 5);
    } catch { /* the lock expires on its own; sweep recovers it */ }
  }
}

/** evaluateEpic with the models, prompt and verifier passed in. Never throws. requestId: the one from the Evaluate now click */
export async function evaluateEpicWith(core: EvalCore, d: Deps, epicKey: string, reason: EvalReason, requestId?: string): Promise<EvalOutcome> {
  try {
    return await run(core, d, epicKey, reason, d.clock.newId(), requestId);
  } catch (e) {
    const failed = message(e);
    try { await patchComponent(d, epicKey, { state: 'error', lastError: failed }); } catch { /* nothing else to do */ }
    return { failed };
  }
}

/** What the installed app uses: the models and the pause fixed in the version's code, the prompt and the verifier */
export const PRODUCTION_CORE: EvalCore = { models: MODELS, paused: EVALUATION_PAUSED, buildPrompt, verifyEvaluation };

/** Evaluates an epic with the production core. Called by the queue consumer. Never throws */
export function evaluateEpic(d: Deps, epicKey: string, reason: EvalReason, requestId?: string): Promise<EvalOutcome> {
  return evaluateEpicWith(PRODUCTION_CORE, d, epicKey, reason, requestId);
}
