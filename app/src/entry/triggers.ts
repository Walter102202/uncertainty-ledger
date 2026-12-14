// The triggers: they turn each Jira event into a JiraEvent and call ingestEvent; they do nothing else.
// The lifecycle and hourly triggers only queue work. None of them throws: Forge does not retry a failed trigger
// (except with InvocationError) and what is lost is recovered by sweep or the next event on the same epic.
// Payload shape: events-reference/jira (read on 2026-12-08). Events can take up to 3 minutes.
import { message } from '../app/evaluateEpic';
import { ingestEvent, type JiraEvent } from '../app/ingestEvent';
import type { Deps, QueuePort } from '../ports';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' ? v as Obj : null);
const id = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : null);

/** Jira changelog names that do not match the field id ingestEvent uses */
const FIELD_ALIASES: Record<string, string> = {
  IssueParentAssociation: 'parent', Parent: 'parent', 'Parent Link': 'parent', 'Epic Link': 'parent', 'Fix Version': 'fixVersions',
};

function fieldOf(item: Obj): string | null {
  const field = id(item.field);
  const fieldId = id(item.fieldId);
  return (field && FIELD_ALIASES[field]) ?? (fieldId && FIELD_ALIASES[fieldId]) ?? fieldId ?? field;
}

function issueChange(e: Obj, issue: string, self: boolean): JiraEvent {
  const items = (obj(e.changelog)?.items as unknown[] | undefined ?? []).map(obj).filter((i): i is Obj => i !== null);
  const fields = items.map(fieldOf).filter((f): f is string => f !== null);
  // The epic the ticket left: its key if the changelog has it, otherwise its id (getIssueBrief accepts both)
  const parent = items.find((i) => fieldOf(i) === 'parent');
  const oldParentKey = parent ? id(parent.fromString) ?? id(parent.from) : null;
  return { t: 'issue', issue, self, fields, oldParentKey };
}

/** The Forge event as a JiraEvent, or null if it is not one the app handles */
export function toJiraEvent(event: unknown): JiraEvent | null {
  const e = obj(event);
  if (!e) return null;
  const self = e.selfGenerated === true;
  const issue = obj(e.issue);
  const issueKey = id(issue?.key) ?? id(issue?.id);
  switch (e.eventType) {
    case 'avi:jira:commented:issue':
    case 'avi:jira:deleted:comment': {
      const commentId = id(obj(e.comment)?.id);
      if (!issueKey || !commentId) return null;
      return { t: e.eventType === 'avi:jira:commented:issue' ? 'comment' : 'comment_deleted', issue: issueKey, commentId, self };
    }
    case 'avi:jira:created:worklog':
    case 'avi:jira:updated:worklog':
    case 'avi:jira:deleted:worklog': {
      const issueId = id(obj(e.worklog)?.issueId);
      return issueId ? { t: 'worklog', issue: issueId, self } : null;
    }
    case 'avi:jira:updated:issue':
      return issueKey ? issueChange(e, issueKey, self) : null;
    case 'avi:jira:deleted:issue': {
      // The docs (Type reference, 2026-12-09) give issue.fields.parent?: { id, key }. The key is used; without it, ingestEvent looks in what is stored
      const parentKey = id(obj(obj(issue?.fields)?.parent)?.key);
      return issueKey ? { t: 'issue_deleted', issue: issueKey, parentKey, self } : null;
    }
    default:
      return null;
  }
}

/** Jira events trigger. Never throws */
export async function onJiraEvent(getDeps: () => Deps, event: unknown): Promise<void> {
  try {
    const e = toJiraEvent(event);
    if (e) await ingestEvent(getDeps(), e);
  } catch (err) {
    console.error(`jira event: ${message(err)}`);
  }
}

async function pushOne(queue: QueuePort, t: 'migrate' | 'sweep'): Promise<void> {
  try {
    await queue.push({ t }, { delaySeconds: 0, serialKey: t });
  } catch (err) {
    console.error(`queue push ${t}: ${message(err)}`);
  }
}

/** avi:forge:installed:app and avi:forge:upgraded:app: queues the migrations. Never throws */
export async function onLifecycle(getQueue: () => QueuePort): Promise<void> {
  try {
    await pushOne(getQueue(), 'migrate');
  } catch (err) {
    console.error(`lifecycle: ${message(err)}`);
  }
}

/** Every hour: migrations (a minor version does not send the upgrade event) and the recovery of lost requests */
export async function onSchedule(getQueue: () => QueuePort): Promise<void> {
  try {
    const queue = getQueue();
    await pushOne(queue, 'migrate');
    await pushOne(queue, 'sweep');
  } catch (err) {
    console.error(`hourly: ${message(err)}`);
  }
}
