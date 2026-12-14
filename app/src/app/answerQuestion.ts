// What the engineer does from the ticket block: answer, and request `Evaluate now`.
// The answer is kept as their own comment in Jira and as a dated row in the ledger.
import type { Deps } from '../ports';
import type { Person, Viewer } from '../core/types';
import { contentHash } from '../core/ledger/chain';
import { LIMITS, inScope, requestEvaluationStatus } from './evaluateEpic';
import { epicOf } from './visibility';

export type PanelErrorCode = 'NOT_FOUND' | 'CANNOT_COMMENT' | 'NO_OPEN_QUESTION' | 'BAD_TEXT' | 'IN_PROGRESS' | 'OP_REUSED' | 'NOT_QUEUED';

const MESSAGES: Record<PanelErrorCode, string> = {
  NOT_FOUND: 'This ticket was not found, or you cannot see it.',
  CANNOT_COMMENT: "You don't have permission to comment on this ticket.",
  NO_OPEN_QUESTION: 'There is no open question on this ticket.',
  BAD_TEXT: `Write an answer of 1 to ${LIMITS.maxAnswerChars} characters.`,
  IN_PROGRESS: 'Your answer is still being saved. Try again in a moment.',
  OP_REUSED: 'Your answer changed while it was being saved. Save it again.',
  NOT_QUEUED: "Your answer is saved, but the check didn't start. Try again.",
};

export class PanelError extends Error {
  constructor(public readonly code: PanelErrorCode) {
    super(MESSAGES[code]);
    this.name = 'PanelError';
  }
}

/**
 * What finishOp stores. ledgerId or rejected: done, a retry returns the same thing.
 * retry: Jira rejected the comment and it was not created; the next attempt (retry + 1) posts it again.
 * reconcile: it is unknown whether the comment was created; the next attempt looks for it before posting.
 */
type OpResult = { ledgerId: number } | { rejected: PanelErrorCode } | { retry: number; reconcile?: true };

type Posted = { id: string; created: string; author: Person };
/** The text bound to the operation: only the call that reserved it writes it, before posting. It never changes */
type BoundText = { hash: string };
/** opId: the client's, the one kept in the Jira comment. key: the operation in the store, the opId on that ticket */
type OpRef = { issueKey: string; opId: string; key: string };

/**
 * Repeating the call with the same opId resumes where it stopped and duplicates nothing. The operation belongs to the opId on that ticket:
 * the same opId on another ticket is another operation, and never returns the result stored for the first one.
 * The opId is bound to the text: the same opId with another text, on the same ticket, is rejected. While another call with that opId is posting, the answer is IN_PROGRESS.
 * v: the person answering. Jira posts the comment in their name through the session; the row's author and date are the ones Jira returns.
 */
export async function answerQuestion(d: Deps, v: Viewer, a: { issueKey: string; text: string; opId: string }): Promise<{ ledgerId: number }> {
  void v;
  const brief = await d.jira.getIssueBrief(a.issueKey, 'user');
  if (!brief) throw new PanelError('NOT_FOUND');
  if (!brief.canComment) throw new PanelError('CANNOT_COMMENT');
  const text = a.text.trim();
  if (text.length === 0 || text.length > LIMITS.maxAnswerChars) throw new PanelError('BAD_TEXT');

  // The operation is stored under the opId and the ticket. The first call to reserve it binds its text, once and before
  // posting anything; other calls with that opId only compare. With no text bound yet, the first call is still running
  // (or died before posting): IN_PROGRESS. Another text: OP_REUSED, always, even if repeated
  const ref: OpRef = { issueKey: brief.key, opId: a.opId, key: `${a.opId}#${brief.key}` };
  const textKey = `${ref.key}#text`;
  const hash = contentHash(text);
  const op = await d.store.reserveOp(ref.key);
  if (op.fresh) {
    await d.store.finishOp(textKey, { hash } satisfies BoundText);
  } else {
    const bound = await d.store.reserveOp(textKey);
    const boundHash = bound.fresh ? null : (bound.result as BoundText | null)?.hash ?? null;
    if (boundHash === null) throw new PanelError('IN_PROGRESS');
    if (boundHash !== hash) throw new PanelError('OP_REUSED');
  }

  let attempt = 0;
  let mine = op.fresh;            // this call is the one allowed to post
  let reconcile = false;          // before posting, look for the comment of an earlier attempt
  if (!op.fresh && op.result !== null) {
    const done = op.result as OpResult;
    if (!('retry' in done)) return replay(done);
    attempt = done.retry + 1;
    reconcile = done.reconcile === true;
    mine = (await d.store.reserveOp(`${ref.key}#attempt:${attempt}`)).fresh;
  }

  let comment: Posted | null = null;
  if (!mine) {
    comment = await lookup(d, ref);
    if (!comment) throw new PanelError('IN_PROGRESS');
  } else if (reconcile) {
    comment = await lookup(d, ref, attempt);
  }
  const asked = await d.store.questions({ issue: brief.key });
  const open = asked.filter((q) => q.status === 'open');
  if (!comment) {
    if (open.length === 0) {
      await d.store.finishOp(ref.key, { rejected: 'NO_OPEN_QUESTION' } satisfies OpResult);
      throw new PanelError('NO_OPEN_QUESTION');
    }
    comment = await post(d, ref, text, attempt);
  }
  const epic = brief.epicKey ?? asked[asked.length - 1]?.epic;
  if (!epic) throw new PanelError('NOT_FOUND');

  const row = await d.store.appendLedger({
    epic, issue: brief.key, kind: 'answer', text, author: comment.author, jiraDate: comment.created,
    sourceId: `comment:${comment.id}@${comment.created}`, supersedes: null,
  }, d.clock.now());
  for (const q of open) await d.store.updateQuestion(q.id, { status: 'answered' });
  // If the evaluation is not queued, the operation stays open: a retry with the same opId requests it again
  if ((await requestEvaluationStatus(d, epic, 'answer', 0)) === 'failed') throw new PanelError('NOT_QUEUED');
  await d.store.finishOp(ref.key, { ledgerId: row.id } satisfies OpResult);
  return { ledgerId: row.id };
}

function replay(done: Exclude<OpResult, { retry: number }>): { ledgerId: number } {
  if ('rejected' in done) throw new PanelError(done.rejected);
  return { ledgerId: done.ledgerId };
}

/**
 * Looks for this opId's comment. If the lookup fails, it is unknown whether it exists: nothing is posted and the answer is IN_PROGRESS.
 * attempt: this call holds the attempt; it records that the next one must look again before posting.
 */
async function lookup(d: Deps, ref: OpRef, attempt?: number): Promise<Posted | null> {
  try {
    return await d.jira.findCommentByOp(ref.issueKey, ref.opId);
  } catch {
    if (attempt !== undefined) await d.store.finishOp(ref.key, { retry: attempt, reconcile: true } satisfies OpResult);
    throw new PanelError('IN_PROGRESS');
  }
}

/**
 * Posts the answer. If Jira fails, checks whether the comment was created: if it is there, adopts it; if not, leaves the
 * operation to retry; if it cannot check, the retry looks for it before posting
 */
async function post(d: Deps, ref: OpRef, text: string, attempt: number): Promise<Posted> {
  try {
    return await d.jira.postAnswerComment(ref.issueKey, text, ref.opId);
  } catch (e) {
    const created = await lookup(d, ref, attempt);
    if (created) return created;
    await d.store.finishOp(ref.key, { retry: attempt } satisfies OpResult);
    throw e;
  }
}

/**
 * `Evaluate now` (and `Try again`): anyone who can see the ticket can request it. queued says whether an evaluation is queued:
 * this request's or one already pending. With no epic, or out of scope, it requests nothing.
 */
export async function evaluateNow(d: Deps, v: Viewer, a: { issueKey: string }): Promise<{ queued: boolean }> {
  void v;
  const brief = await d.jira.getIssueBrief(a.issueKey, 'user');
  if (!brief) throw new PanelError('NOT_FOUND');
  // The block's rule (epicOf): only an epic in the same project as the ticket, that the viewer can see; otherwise the block does not show it
  const epic = await epicOf(d, brief);
  if (!epic || !(await inScope(d, brief))) return { queued: false };
  // One id per click: if the queue delivers the same request twice, evaluateEpic takes it only once
  return { queued: (await requestEvaluationStatus(d, epic.key, 'manual', 0, d.clock.newId())) !== 'failed' };
}
