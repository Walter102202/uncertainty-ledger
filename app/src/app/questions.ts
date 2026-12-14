// The app's questions: which are closed, which are added and which are posted.
// The app asks and quotes; it never writes the answer.
import type { Deps } from '../ports';
import type { EpicSnapshot, Evaluation, Person, QuestionDraft, StoredQuestion } from '../core/types';
import { APP_AUTHOR } from './capture';

export type Outcome = NonNullable<StoredQuestion['outcome']>;
export interface QuestionPlan { close: { id: number; outcome: Outcome }[]; add: QuestionDraft[] }
export interface PublishItem { issue: string; mention: Person | null; questions: StoredQuestion[] }

const sameAsk = (a: { issue: string; test: string }, b: { issue: string; test: string }) => a.issue === b.issue && a.test === b.test;

/**
 * Test already shown: resolved. Answered and the test is still missing: insufficient (even if the result changed).
 * Open, if the result is no longer needs_answer: dropped (the question no longer applies). Otherwise it stays open.
 * Each new question is added if there is no identical open one (same ticket and test).
 * A test the evaluation still asks about does not count as shown: that way a question is not closed and created
 * again on every pass (for example, the quote for that test comes from an excluded ticket, or the evaluation predates
 * verify no longer accepting questions about tests already shown).
 * replaceOpen (evaluation with reason `links`): a new question with another text for the same ticket and test
 * replaces the open one, which is closed as dropped. That way the question can name the pull requests that arrived.
 */
export function planQuestions(ev: Evaluation, stored: StoredQuestion[], o: { replaceOpen?: boolean } = {}): QuestionPlan {
  const close: QuestionPlan['close'] = [];
  let stillOpen: StoredQuestion[] = [];
  const asked = new Set(ev.verdict === 'needs_answer' ? ev.questions.map((q) => q.test) : []);
  for (const q of stored) {
    if (q.status === 'closed') continue;
    if (ev.tests[q.test].status === 'shown' && !asked.has(q.test)) close.push({ id: q.id, outcome: 'resolved' });
    else if (q.status === 'answered') close.push({ id: q.id, outcome: 'insufficient' });
    else if (ev.verdict !== 'needs_answer') close.push({ id: q.id, outcome: 'dropped' });
    else stillOpen.push(q);
  }
  const add: QuestionDraft[] = [];
  if (ev.verdict === 'needs_answer') {
    if (o.replaceOpen) {
      const replaced = stillOpen.filter((q) => {
        const drafts = ev.questions.filter((draft) => sameAsk(q, draft));
        return drafts.length > 0 && !drafts.some((draft) => draft.text === q.text);
      });
      for (const q of replaced) close.push({ id: q.id, outcome: 'dropped' });
      stillOpen = stillOpen.filter((q) => !replaced.includes(q));
    }
    for (const draft of ev.questions) {
      if (stillOpen.some((q) => sameAsk(q, draft)) || add.some((a) => sameAsk(a, draft))) continue;
      add.push(draft);
    }
  }
  return { close, add };
}

/**
 * Open unposted questions, grouped by ticket, except on tickets no longer in the epic
 * or that already have `max` app comments (those read plus those posted in this pass).
 */
export function planPublish(questions: StoredQuestion[], s: EpicSnapshot, postedNow: Map<string, number>, max: number): PublishItem[] {
  const issues = new Map([s.epic, ...s.issues].map((i) => [i.key, i]));
  const out: PublishItem[] = [];
  for (const q of questions) {
    if (q.status !== 'open' || q.commentId !== null) continue;
    const i = issues.get(q.issue);
    if (!i) continue;
    const appComments = i.comments.filter((c) => c.byApp).length + (postedNow.get(i.key) ?? 0);
    if (appComments >= max) continue;
    const item = out.find((p) => p.issue === q.issue);
    if (item) item.questions.push(q);
    else out.push({ issue: q.issue, mention: i.assignee, questions: [q] });   // today's assignee, not the one at the time of asking
  }
  return out;
}

/** Margin for comparing a comment's Jira date with askedAt, which is dated by the app's clock */
const CLOCK_SKEW_MS = 60_000;
const flat = (t: string): string => t.replace(/\s+/g, ' ').trim();

/**
 * A question with no comment may have one in Jira: it was created but the response was lost, or saving its id failed.
 * It adopts the app comment (byApp) that carries the question's text, is dated after the question was asked, and that no
 * other question on the ticket claims as its own. Returns the questions with the resulting commentId.
 */
async function adoptPosted(d: Deps, s: EpicSnapshot, open: StoredQuestion[]): Promise<StoredQuestion[]> {
  const issues = new Map([s.epic, ...s.issues].map((i) => [i.key, i]));
  const linked = new Map<string, Set<string>>();
  const out: StoredQuestion[] = [];
  for (const q of open) {
    const i = issues.get(q.issue);
    if (q.commentId !== null || !i || !i.comments.some((c) => c.byApp)) { out.push(q); continue; }
    let taken = linked.get(q.issue);
    if (!taken) {
      taken = new Set((await d.store.questions({ issue: q.issue })).map((x) => x.commentId).filter((c): c is string => c !== null));
      linked.set(q.issue, taken);
    }
    const since = Date.parse(q.askedAt) - CLOCK_SKEW_MS;
    const found = i.comments.find((c) => c.byApp && !taken.has(c.id) && Date.parse(c.created) >= since && flat(c.body).includes(flat(q.text)));
    if (!found) { out.push(q); continue; }
    await d.store.updateQuestion(q.id, { commentId: found.id });
    out.push({ ...q, commentId: found.id });
  }
  return out;
}

/**
 * Posts the open questions that have no comment (planPublish). If Jira rejects the comment, the question stays
 * unposted, is still shown in the ticket block and is retried on the next pass. Before posting, it adopts
 * the comment an earlier attempt left in Jira without knowing it (adoptPosted).
 * postedNow counts the app comments posted in this pass, per ticket.
 */
export async function publishPending(d: Deps, s: EpicSnapshot, postedNow: Map<string, number>, max: number): Promise<void> {
  const open = await adoptPosted(d, s, await d.store.questions({ epic: s.epic.key, status: 'open' }));
  for (const item of planPublish(open, s, postedNow, max)) {
    let comment: { id: string };
    try {
      comment = await d.jira.postQuestionComment(item.issue, item.mention, item.questions.map((q) => ({ issue: q.issue, test: q.test, text: q.text })));
    } catch {
      // The comment may have been created even though the response did not arrive, and this pass's read does not see it: the ticket
      // is not tried again in this pass. The next one reads it and adopts it, or posts it if it is not there
      postedNow.set(item.issue, Number.POSITIVE_INFINITY);
      continue;
    }
    postedNow.set(item.issue, (postedNow.get(item.issue) ?? 0) + 1);
    for (const q of item.questions) await d.store.updateQuestion(q.id, { commentId: comment.id });
  }
}

/**
 * The whole questions step: close, add (first its question row, then the question) and post. Repeating it duplicates nothing.
 * replaceOpen: see planQuestions (only in the evaluation with reason `links`)
 */
export async function applyQuestions(d: Deps, s: EpicSnapshot, ev: Evaluation, inputHash: string, now: string, postedNow: Map<string, number>, max: number,
  o: { replaceOpen?: boolean } = {}): Promise<void> {
  const epic = s.epic.key;
  const plan = planQuestions(ev, await d.store.questions({ epic }), o);
  for (const c of plan.close) await d.store.updateQuestion(c.id, { status: 'closed', outcome: c.outcome });
  const assignees = new Map([s.epic, ...s.issues].map((i) => [i.key, i.assignee]));
  for (const q of plan.add) {
    await d.store.appendLedger({
      epic, issue: q.issue, kind: 'question', text: q.text, author: APP_AUTHOR, jiraDate: null,
      sourceId: `question:${inputHash}:${q.issue}:${q.test}`, supersedes: null,
    }, now);
    await d.store.addQuestion({
      epic, issue: q.issue, test: q.test, text: q.text, status: 'open', outcome: null, askedAt: now, askedOf: assignees.get(q.issue) ?? null, commentId: null,
    });
  }
  await publishPending(d, s, postedNow, max);
}
