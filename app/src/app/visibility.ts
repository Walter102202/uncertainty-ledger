// Which tickets the viewer can see today, asking Jira with their session (access review of 2026-12-09).
// The quotes, the answers and the model's reason were read with the app's account at the time. Later a ticket
// may get a security level or stop being visible to someone who does see the project. Before showing anything
// that came from a ticket, the views ask here. What is stored is not touched: the ledger stays complete.
import type { Component, Evaluation, IssueBrief, LedgerRow, Quote, Viewer } from '../core/types';
import type { Deps } from '../ports';
import { canSeeProject } from './access';
import type { AppDeps } from './wiring';

/** Project of a ticket key (PW-1502 → PW). Project keys have no hyphen */
const projectOfKey = (key: string): string => (key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : key);

/**
 * Of these keys, the ones the viewer can see today in Jira. known: keys already checked with their session (not asked
 * again). A key from a project they cannot see is left out without asking; the rest go together to
 * jira.visibleIssues (bulkfetch as the user, 100 at a time), which leaves out what does not exist, is not visible or has a
 * security level. If Jira fails, none counts as visible: nothing is shown without knowing, and the view does not fail
 */
export async function visibleIssues(d: { jira: AppDeps['jira'] }, v: Viewer, keys: Iterable<string>, known: Iterable<string> = []): Promise<Set<string>> {
  const seen = new Set(known);
  const ask = [...new Set(keys)].filter((k) => !seen.has(k) && canSeeProject(v, projectOfKey(k)));
  if (ask.length === 0) return seen;
  try {
    const answer = await d.jira.visibleIssues(ask);
    for (const k of ask) if (answer.has(k)) seen.add(k);
  } catch { /* none visible */ }
  return seen;
}

/**
 * A ticket's epic, also read as the viewer. null if they cannot see it (another project, security level) or if it is in
 * a different project from the ticket: that is getEpicSnapshot's rule, which leaves out a child from another project. Used by the
 * ticket block (getPanelView) and `Evaluate now` (evaluateNow)
 */
export async function epicOf(d: Pick<Deps, 'jira'>, brief: IssueBrief): Promise<IssueBrief | null> {
  if (!brief.epicKey) return null;
  const epic = brief.epicKey === brief.key ? brief : await d.jira.getIssueBrief(brief.epicKey, 'user');
  return epic && epic.projectKey === brief.projectKey ? epic : null;
}

/**
 * The id of the comment a row's text came from ('comment:<id>@<date>'), or null if it came from something else. Capture's
 * deletion mark ('comment:<id>@deleted') carries a fixed app text, nothing from the comment: also null
 */
export function commentIdOf(sourceId: string): string | null {
  const m = /^comment:(.+)@([^@]*)$/.exec(sourceId);
  return m && m[2] !== 'deleted' ? m[1]! : null;
}

/**
 * Of these rows, the ones the viewer can read today in Jira through their comment: a comment may be restricted to a
 * group or role (or deleted) after capture, even if the ticket is still visible. One Jira request per ticket with comment
 * rows (jira.visibleComments, with their session). If Jira fails, that ticket's comment rows are not
 * shown; the rest are. What is stored is not touched
 */
export async function withVisibleComments(d: AppDeps, rows: LedgerRow[]): Promise<LedgerRow[]> {
  const tickets = [...new Set(rows.filter((r) => commentIdOf(r.sourceId) !== null).map((r) => r.issue))];
  const none = new Set<string>();
  const byTicket = new Map(await Promise.all(tickets.map(async (k) => [k, await d.jira.visibleComments(k).catch(() => none)] as const)));
  return rows.filter((r) => {
    const id = commentIdOf(r.sourceId);
    return id === null || (byTicket.get(r.issue)?.has(id) ?? false);
  });
}

/** The tickets a result shows sentences from: the tests, the evidence and the 49(f) draft */
export function citedIssues(e: Evaluation): string[] {
  const quotes = [...Object.values(e.tests).map((t) => t.quote), ...e.evidence, ...e.infoSought];
  return [...new Set(quotes.flatMap((q) => (q ? [q.issue] : [])))];
}

/** The tickets the model read to write the reason: the quoted ones and all the ones it assigned roles to */
export function readIssues(e: Evaluation): string[] {
  return [...new Set([...citedIssues(e), ...e.issues.map((i) => i.key)])];
}

/**
 * The result as someone can see it: without sentences from tickets they cannot see (each test keeps its status).
 * complete: false if the viewer cannot see one of the tickets the model read; then the reason is not shown
 */
export function evaluationFor(e: Evaluation, seen: ReadonlySet<string>): { ev: Evaluation; complete: boolean } {
  const ok = (q: Quote): boolean => seen.has(q.issue);
  const tests = Object.fromEntries(
    Object.entries(e.tests).map(([k, t]) => [k, { status: t.status, quote: t.quote && ok(t.quote) ? t.quote : null }]),
  ) as Evaluation['tests'];
  return {
    ev: { ...e, tests, evidence: e.evidence.filter(ok), infoSought: e.infoSought.filter(ok) },
    complete: readIssues(e).every((k) => seen.has(k)),
  };
}

/** A routine's reason when the viewer cannot see every ticket the model read: the table's fixed text */
export const HIDDEN_REASON = 'Routine';

/**
 * The tickets from which the Section G table shows something about a project: for a routine, all the ones the model read
 * (its reason goes among what is not claimed); otherwise, those of the unconfirmed 49(f) draft
 */
export function sectionGIssues(c: Component): string[] {
  if (!c.latest) return [];
  if (c.verdict === 'routine') return readIssues(c.latest);
  return c.claim !== 'confirmed' ? [...new Set(c.latest.infoSought.map((q) => q.issue))] : [];
}

/**
 * A project with what the viewer can read of its result in the table: the 49(f) draft without sentences from tickets they
 * cannot see and, for a routine (the table shows its reason among what is not claimed), the fixed text if they cannot see a ticket the
 * model read to write it. What is confirmed carries the approved text and stays the same. Used by the tab and the DRAFT CSV
 */
export function componentFor(c: Component, seen: ReadonlySet<string>): Component {
  if (!c.latest || (c.verdict !== 'routine' && c.claim === 'confirmed')) return c;
  const { ev, complete } = evaluationFor(c.latest, seen);
  return { ...c, latest: { ...c.latest, infoSought: ev.infoSought, reason: c.verdict === 'routine' && !complete ? HIDDEN_REASON : c.latest.reason } };
}
