// What is stored without calling the model: hours, answers, edits and deletions.
// planCapture decides; capture writes. Every new row is appended: nothing is overwritten.
import type { Deps } from '../ports';
import type { EpicSnapshot, HoursRow, IssueSnap, LedgerInput, LedgerRow, Person, StoredQuestion } from '../core/types';

export const DELETED = '[deleted]';
/** Author of what the app itself records: questions, results and the deletions it sees */
export const APP_AUTHOR: Person = { key: 'app:uncertainty-ledger', name: 'Uncertainty Ledger' };
/** Author of a quote taken from the title or the description: Jira does not say who wrote that field */
export const UNKNOWN_AUTHOR: Person = { key: 'jira:unknown', name: 'Unknown author' };

export interface CapturePlan {
  hours: HoursRow[] | null;   // null: Jira did not let us read the hours, so the stored ones are left alone
  rows: LedgerInput[];
  answered: number[];         // open questions that move to answered
}

const instant = (d: string): number => Date.parse(d);
/** Two dates are the same if they are the same text or the same instant, even in another format */
const sameInstant = (a: string, b: string): boolean => a === b || (!Number.isNaN(instant(a)) && instant(a) === instant(b));
const before = (a: string, b: string): boolean => instant(a) < instant(b);
const revisionOf = (sourceId: string): string => sourceId.slice(sourceId.lastIndexOf('@') + 1);
const latest = (rows: LedgerRow[]): LedgerRow | null => rows.reduce<LedgerRow | null>((a, r) => (a && a.n > r.n ? a : r), null);

function commentIdOf(sourceId: string): string | null {
  if (!sourceId.startsWith('comment:')) return null;
  return sourceId.slice('comment:'.length, sourceId.lastIndexOf('@'));
}

const hoursText = (seconds: number, started: string): string =>
  `Logged ${Math.round(seconds / 36) / 100} h, started ${started}`;

/** rows: the answer and hours rows the epic already has. questions: all of the epic's questions */
export function planCapture(s: EpicSnapshot, rows: LedgerRow[], questions: StoredQuestion[]): CapturePlan {
  const epic = s.epic.key;
  const all: IssueSnap[] = [s.epic, ...s.issues];
  const plan: CapturePlan = { hours: null, rows: [], answered: [] };

  if (s.hoursRead) {
    plan.hours = [];
    for (const i of all) {
      for (const w of i.worklogs) {
        plan.hours.push({ epic, issue: i.key, worklogId: w.id, person: w.author, started: w.started, seconds: w.seconds });
        const sourceId = `worklog:${w.id}@${w.updated}`;   // each edit of the worklog in Jira is a new row
        const prev = latest(rows.filter((r) => r.kind === 'hours' && r.sourceId.startsWith(`worklog:${w.id}@`)));
        if (prev && prev.sourceId === sourceId) continue;
        const text = hoursText(w.seconds, w.started);
        plan.rows.push({ epic, issue: i.key, kind: 'hours', text, author: w.author, jiraDate: w.started, sourceId, supersedes: prev?.id ?? null });
      }
    }
  }

  const answersByComment = new Map<string, LedgerRow[]>();
  for (const r of rows) {
    const id = r.kind === 'answer' ? commentIdOf(r.sourceId) : null;
    if (id !== null) answersByComment.set(id, [...(answersByComment.get(id) ?? []), r]);
  }

  const answered = new Set<number>();
  for (const i of all) {
    // Only a question still pending (open, or answered but not yet evaluated) turns a new comment into an answer: with all
    // of the ticket's questions closed, a comment like "release is live" answers nothing. What is already stored as an
    // answer is tracked by the comment id (edits and deletion)
    const asked = questions.filter((q) => q.issue === i.key && q.status !== 'closed');
    for (const c of i.comments) {
      if (c.byApp) continue;
      const edited = c.updated !== null && !sameInstant(c.updated, c.created);
      const revision = edited ? c.updated! : c.created;
      const prev = latest(answersByComment.get(c.id) ?? []);
      const askedBefore = asked.filter((q) => before(q.askedAt, revision));
      if (!prev && askedBefore.length === 0) continue;   // not an answer to anything
      for (const q of askedBefore) if (q.status === 'open') answered.add(q.id);
      if (prev && (!edited || sameInstant(revisionOf(prev.sourceId), revision))) continue;   // this version is already stored
      plan.rows.push({
        epic, issue: i.key, kind: 'answer', text: c.body, author: edited ? (c.updateAuthor ?? c.author) : c.author,
        jiraDate: revision, sourceId: `comment:${c.id}@${revision}`, supersedes: prev?.id ?? null,
      });
    }
  }
  plan.answered = [...answered];

  const present = new Map(all.map((i) => [i.key, new Set(i.comments.map((c) => c.id))]));
  for (const [id, revisions] of answersByComment) {
    const last = latest(revisions)!;
    const comments = present.get(last.issue);
    if (last.text === DELETED || !comments || comments.has(id)) continue;   // already recorded, ticket outside the epic, or still there
    plan.rows.push({ epic, issue: last.issue, kind: 'answer', text: DELETED, author: APP_AUTHOR, jiraDate: null, sourceId: `comment:${id}@deleted`, supersedes: last.id });
  }
  return plan;
}

/** Applies planCapture to what is stored */
export async function capture(d: Deps, s: EpicSnapshot, now: string): Promise<void> {
  const epic = s.epic.key;
  const answers = await d.store.findLedger({ epic, kind: 'answer' });
  const hours = await d.store.findLedger({ epic, kind: 'hours' });
  const questions = await d.store.questions({ epic });
  const plan = planCapture(s, [...answers, ...hours], questions);
  if (plan.hours) await d.store.replaceHours(epic, plan.hours);
  for (const r of plan.rows) await d.store.appendLedger(r, now);
  for (const id of plan.answered) await d.store.updateQuestion(id, { status: 'answered' });
}
