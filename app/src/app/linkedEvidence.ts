// Linked evidence for the ticket block: pull requests and deployments from Teamwork Graph.
// The block requests it when it opens, on behalf of the viewer (resolver loadLinkedEvidence). Rules:
// - The ticket first, as the user: if they cannot see it, FORBIDDEN, same as getPanelView. With no epic, or out of scope
//   (project not enabled and not sample data), the graph is not queried and nothing is stored: it answers 'unavailable' (the block
//   does not show the section in those states).
// - Returns only what the graph gives the viewer. What another person stored is not shown here: it may come from a
//   repository this person cannot see.
// - What arrives is stored with upsertLinks, which never deletes: someone who sees fewer links does not remove another's.
// - Each new link leaves a `link` row BEFORE it is stored. If the row fails, the link is still new and goes in
//   on the next open; appendLedger does not duplicate an identical row. That way no link is stored without its row.
// - 'unavailable' or a graph error: nothing is deleted or written, and it does not throw. If storing fails, what arrived
//   is still shown and the next open tries again.
// - New links on a `Needs an answer` epic: an evaluation is requested with reason `links` (unless the evaluation
//   is paused). Links go into the prompt as a hint; they are never a quote (core/ai/prompt.ts and verify.ts).
import { forbidden } from './access';
import { APP_AUTHOR } from './capture';
import { inScope } from './evaluateEpic';
import type { AppDeps } from './wiring';
import { contentHash } from '../core/ledger/chain';
import type { LedgerInput, LinkedItem, Person, Viewer } from '../core/types';

const PR_STATE: Record<string, string> = {
  DECLINED: 'Closed without merge', MERGED: 'Merged', OPEN: 'Open', DRAFT: 'Draft',
};
const DEPLOYMENT_STATE: Record<string, string> = {
  SUCCESSFUL: 'Successful', FAILED: 'Failed', IN_PROGRESS: 'In progress', PENDING: 'Pending', ROLLED_BACK: 'Rolled back', CANCELLED: 'Cancelled',
};
/** The ledger's source_id holds 512 characters; a longer id is stored by its fingerprint */
const MAX_SOURCE_ID = 500;

/** The ledger line for a link. No date: the row carries it separately (jiraDate) */
export function linkText(item: LinkedItem): string {
  if (item.kind === 'team') return `Team: ${item.title}`;
  if (item.kind === 'deployment') {
    return `Deployment: ${item.title}${item.detail ? ` (${item.detail})` : ''}. ${DEPLOYMENT_STATE[item.state] ?? 'State unknown'}`;
  }
  return `Pull request: ${item.title}. ${PR_STATE[item.state] ?? 'State unknown'}`;
}

/**
 * Identity of the `link` row: the ticket, the kind and the graph id, the same things that tell links apart in upsertLinks
 * within an epic. With the ticket included, a pull request linked to two tickets leaves a row on each.
 */
export function linkSourceId(item: LinkedItem): string {
  const plain = `link:${item.issue}:${item.kind}:${item.id}`;
  return plain.length <= MAX_SOURCE_ID ? plain : `link:${item.issue}:${item.kind}:sha256:${contentHash(item.id)}`;
}

/** Row author: whoever opened the pull request, if the graph says so; otherwise the app, which recorded it */
function authorOf(item: LinkedItem): Person {
  return item.author ? { key: `external:${item.author}`, name: item.author } : APP_AUTHOR;
}

function linkRow(epic: string, item: LinkedItem): LedgerInput {
  return {
    epic, issue: item.issue, kind: 'link', text: linkText(item), author: authorOf(item),
    jiraDate: item.date, sourceId: linkSourceId(item), supersedes: null,
  };
}

const identity = (l: LinkedItem): string => `${l.kind}\u0000${l.id}`;

/** Rows for the new links, then the links, and last the evaluation request. May throw: the caller catches it */
async function keep(d: AppDeps, epic: string, issue: string, items: LinkedItem[]): Promise<void> {
  const known = new Set((await d.store.getLinks(epic)).filter((l) => l.issue === issue).map(identity));
  const fresh: LinkedItem[] = [];
  for (const item of items) {
    const id = identity(item);
    if (known.has(id)) continue;
    known.add(id);
    fresh.push(item);
  }
  const now = d.clock.now();
  for (const item of fresh) await d.store.appendLedger(linkRow(epic, item), now);
  await d.store.upsertLinks(epic, issue, items);

  if (fresh.length === 0 || d.core.evaluationPaused) return;
  if ((await d.store.getComponent(epic))?.verdict !== 'needs_answer') return;
  await d.core.requestEvaluation(d, epic, 'links', 0);
}

/** Resolver loadLinkedEvidence. Visible to anyone who can see the ticket */
export async function loadLinkedEvidence(d: AppDeps, v: Viewer, issueKey: string): Promise<LinkedItem[] | 'unavailable'> {
  void v;
  const brief = await d.jira.getIssueBrief(issueKey, 'user');
  if (!brief) throw forbidden();
  if (!brief.epicKey || !(await inScope(d, brief))) return 'unavailable';

  let got: LinkedItem[] | 'unavailable';
  try {
    got = await d.graph.linkedEvidence(brief.id, brief.key);
  } catch {
    return 'unavailable';
  }
  if (got === 'unavailable') return 'unavailable';

  const items = got.map((i) => ({ ...i, issue: brief.key }));
  try {
    await keep(d, brief.epicKey, brief.key, items);
  } catch {
    /* what is new stays new: the next open writes whatever is missing */
  }
  return items;
}
