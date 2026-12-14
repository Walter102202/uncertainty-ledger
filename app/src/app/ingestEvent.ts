// A Jira event enters the app. It only decides which epic to evaluate and requests it through the queue.
// Never throws: a lost event is recovered by sweep or by the next event on the same epic.
import type { Deps } from '../ports';
import { isSelfTestEpic, listAppComponents } from './components';
import { LIMITS, inScope, requestEvaluation } from './evaluateEpic';

export type JiraEvent =
  | { t: 'comment'; issue: string; commentId: string; self: boolean }          // created or edited: Forge sends the same event
  | { t: 'comment_deleted'; issue: string; commentId: string; self: boolean }
  | { t: 'worklog'; issue: string; self: boolean }                             // issue: key or id, whatever the event carries
  | { t: 'issue'; issue: string; self: boolean; fields: string[]; oldParentKey: string | null }
  | { t: 'issue_deleted'; issue: string; parentKey: string | null; self: boolean };   // parentKey: issue.fields.parent.key, if the event carries it

/** Ticket fields that change what the AI reads */
const RELEVANT_FIELDS = new Set(['summary', 'description', 'status', 'labels', 'fixVersions', 'issuetype', 'parent']);

/** Requests an evaluation of this ticket's epic, if it has one and it is in scope. False if Jira gives no epic for it */
async function requestFor(d: Deps, issueKey: string): Promise<boolean> {
  const b = await d.jira.getIssueBrief(issueKey, 'app');
  if (!b || !b.epicKey) return false;
  if (await inScope(d, b)) await requestEvaluation(d, b.epicKey, 'event', LIMITS.eventDelaySeconds);
  return true;
}

/**
 * The epics a ticket Jira no longer has belonged to: the ones that name it in their last result and, if none,
 * those of its ledger rows. Without the database self-test ones, nor the epic itself if it was the one deleted
 */
async function epicsOfDeleted(d: Deps, issueKey: string): Promise<string[]> {
  const stored = [...await listAppComponents(d.store, 'real'), ...await listAppComponents(d.store, 'sample')];
  const named = stored.filter((c) => c.latest?.issues.some((i) => i.key === issueKey)).map((c) => c.epic);
  const epics = named.length > 0 ? named : (await d.store.findLedger({ issue: issueKey })).map((r) => r.epic);
  return [...new Set(epics)].filter((e) => e !== issueKey && !isSelfTestEpic(e));
}

/**
 * A deleted ticket (avi:jira:deleted:issue). Jira sends no events for its comments or its hours (docs: cascading
 * events), and it can no longer be read: the epic comes from the parent the event carries (a subtask carries its story) or from what is stored.
 * Jira decides the scope with the live epic (requestFor): a deleted or out-of-scope epic is not requested
 */
async function onIssueDeleted(d: Deps, issueKey: string, parentKey: string | null): Promise<void> {
  if (parentKey) {
    try { if (await requestFor(d, parentKey)) return; } catch { /* look in what is stored */ }
  }
  for (const epic of await epicsOfDeleted(d, issueKey)) {
    try { await requestFor(d, epic); } catch { /* go on with the next one */ }
  }
}

export async function ingestEvent(d: Deps, e: JiraEvent): Promise<void> {
  try {
    if (e.self) return;
    if (e.t === 'issue_deleted') { await onIssueDeleted(d, e.issue, e.parentKey); return; }
    if (e.t === 'issue') {
      // The epic the ticket left also changes, even if the ticket now has no epic
      if (e.fields.includes('parent') && e.oldParentKey) {
        try { await requestFor(d, e.oldParentKey); } catch { /* go on with the new epic */ }
      }
      if (!e.fields.some((f) => RELEVANT_FIELDS.has(f))) return;
    }
    await requestFor(d, e.issue);
  } catch {
    /* never throws */
  }
}
