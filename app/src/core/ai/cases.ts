// Turns a frozen case (src/regression/cases/) into the EpicSnapshot the core reads.
// Cases have no accountId: every person gets key 'case:unknown' and their name as written.
// Dates stay as the case writes them (YYYY-MM-DD), which is also ISO 8601.
import type { CommentSnap, EpicSnapshot, FrozenCase, IssueSnap, Person, WorklogSnap } from '../types';

interface CaseIssue {
  key: string; issue_type: string; summary: string; description?: string;
  labels?: string[]; components?: string[]; status: string;
  created: string; resolved?: string | null; fix_versions?: string[];
  worklog_hours?: number;
  comments?: { author: string; created: string; body: string; by_app?: boolean }[];
}

export const CASE_UNKNOWN = 'case:unknown';
/** Author of the comments the app itself wrote (in the cases, the ones marked by_app: true) */
export const APP_PERSON: Person = { key: 'app', name: 'Uncertainty Ledger' };
const person = (name: string): Person => ({ key: CASE_UNKNOWN, name });

function toIssue(raw: CaseIssue): IssueSnap {
  const resolved = raw.resolved ?? null;
  const comments: CommentSnap[] = (raw.comments ?? []).map((c, i) => ({
    id: `${raw.key}#${i + 1}`,
    author: c.by_app ? { ...APP_PERSON } : person(c.author),
    created: c.created,
    updated: null,
    updateAuthor: null,
    body: c.body,
    byApp: c.by_app === true,
  }));
  const hours = raw.worklog_hours ?? 0;
  const worklogs: WorklogSnap[] = hours > 0
    ? [{ id: `${raw.key}#w1`, author: person('unknown'), started: resolved ?? raw.created, seconds: Math.round(hours * 3600), updated: resolved ?? raw.created }]
    : [];
  return {
    id: raw.key,
    key: raw.key,
    type: raw.issue_type,
    summary: raw.summary,
    description: raw.description ?? '',
    labels: raw.labels ?? [],
    components: raw.components ?? [],
    status: raw.status,
    done: resolved !== null || raw.status.toLowerCase() === 'done',
    created: raw.created,
    resolved,
    fixVersions: raw.fix_versions ?? [],
    assignee: null,
    comments,
    worklogs,
    descriptionSource: { author: null, date: null },   // cases do not say who wrote the description
  };
}

export function caseToSnapshot(c: FrozenCase): EpicSnapshot {
  const epic = toIssue(c.epic as unknown as CaseIssue);
  return {
    projectKey: epic.key.split('-')[0] ?? epic.key,
    isSample: false,
    company: c.company,
    hoursRead: true,
    releases: c.product_releases.map((r) => ({ ...r })),
    epic,
    issues: (c.issues as unknown as CaseIssue[]).map(toIssue),
  };
}
