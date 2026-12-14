// What the Rovo agent reports: the proof status of a ticket's epic and the open questions
// asked of the person asking. Read only: it does not call the model or the graph, and writes nothing.
// The person asking arrives as a Viewer, built by the server from the session, never from what the chat sends.
// Access to each ticket is checked by reading it as that person (getIssueBrief 'user'; checked on a demo site, 2026-12-09:
// api.asUser() works inside an action). If Jira does not answer that read, the stored data is not used to reply.
// Security review of 2026-12-09: the epic is read with the same rule as the panel (the person can see it and it is in the same
// project as the ticket), and the tickets of the tests and of the questions go through visibleIssues, as in the views.
import type { StoredQuestion, TestStatus, Verdict, Viewer } from '../core/types';
import type { Deps } from '../ports';
import { panelTests } from './views';
import { epicOf, evaluationFor, readIssues, visibleIssues } from './visibility';

/** Fixed texts for the person, in English: the agent repeats them as is */
export const PROOF_MSG = {
  accessUnknown: "I can't check your access to that ticket.",
  accessUnknownList: "I can't check your access to your tickets.",
  noEpic: 'That ticket is not part of an epic. Add it to an epic to track proof.',
  inactiveProject: 'Uncertainty Ledger is not active in that project. A Jira admin can activate it in the app settings.',
} as const;

export type ProofStatusCode = 'ACCESS_UNKNOWN' | 'NO_EPIC' | 'INACTIVE_PROJECT';

/** What is not a status: the action's edge shows it with its fixed text */
export class ProofStatusError extends Error {
  constructor(readonly code: ProofStatusCode, message: string) { super(message); this.name = 'ProofStatusError'; }
}

export interface ProofStatus {
  epic: string; name: string; verdict: Verdict | null;
  tests: { label: string; status: TestStatus; issue: string | null; date: string | null }[];
  records: number; openQuestions: string[];
}

export interface OpenQuestion { issue: string; question: string; askedAt: string }

/** Tickets read at once when checking access: each read is two or three requests to Jira */
const ACCESS_READS_AT_ONCE = 5;

const projectOf = (issueKey: string): string => issueKey.split('-')[0] ?? issueKey;
const oldestFirst = (x: StoredQuestion, y: StoredQuestion): number => x.askedAt.localeCompare(y.askedAt) || x.id - y.id;

/** The ticket read as the person: null if it does not exist or they cannot see it. If Jira does not answer, ACCESS_UNKNOWN with the given text */
async function briefAsUser(d: Deps, issueKey: string, unknownText: string) {
  try {
    return await d.jira.getIssueBrief(issueKey, 'user');
  } catch {
    throw new ProofStatusError('ACCESS_UNKNOWN', unknownText);
  }
}

/**
 * The status of the epic of ticket `key` (or of the epic itself), if the person can see that ticket in Jira.
 * tests: the four IRS tests with the ticket and date of their quote, without the text: the agent reports what has dated
 * proof and what is missing, it does not rewrite it. openQuestions: the epic's open questions in projects the person can see.
 * Throws ProofStatusError if access could not be checked, if the ticket is not in an epic, or if the real project is not active
 */
export async function getProofStatus(d: Deps, v: Viewer, key: string): Promise<ProofStatus | { notFound: true }> {
  const brief = await briefAsUser(d, key, PROOF_MSG.accessUnknown);
  if (!brief) return { notFound: true };
  if (!brief.epicKey) throw new ProofStatusError('NO_EPIC', PROOF_MSG.noEpic);
  let epicBrief;
  try {
    epicBrief = await epicOf(d, brief);
  } catch {
    throw new ProofStatusError('ACCESS_UNKNOWN', PROOF_MSG.accessUnknown);
  }
  if (!epicBrief) throw new ProofStatusError('NO_EPIC', PROOF_MSG.noEpic);
  const settings = await d.store.getSettings();
  if (!brief.isSample && !settings.activeProjects.includes(brief.projectKey)) throw new ProofStatusError('INACTIVE_PROJECT', PROOF_MSG.inactiveProject);

  const epic = brief.epicKey;
  const [c, counts, open] = await Promise.all([
    d.store.getComponent(epic),
    d.store.ledgerCounts(),
    d.store.questions({ epic, status: 'open' }),
  ]);
  // A single Jira request for the quoted tickets and the questions' tickets; the requested ticket and the epic are already checked
  const asked = [...(c?.latest ? readIssues(c.latest) : []), ...open.map((q) => q.issue)];
  const seen = await visibleIssues(d, v, asked, [brief.key, epic]);
  const latest = c?.latest ? evaluationFor(c.latest, seen).ev : null;
  return {
    epic, name: c?.name ?? epic, verdict: c?.verdict ?? null,
    tests: latest ? panelTests(latest, []).map((t) => {
      const q = latest.tests[t.key].quote;
      return { label: t.label, status: t.status, issue: q?.issue ?? null, date: q?.source.date ?? null };
    }) : [],
    records: counts[epic] ?? 0,
    openQuestions: [...open].filter((q) => seen.has(q.issue)).sort(oldestFirst).map((q) => q.text),
  };
}

/**
 * The open questions asked of the person asking, oldest first, only on tickets they can still see and, for real
 * data, in active projects. Each ticket is read once as the person. Throws ProofStatusError if Jira does not answer
 */
export async function listOpenQuestions(d: Deps, v: Viewer): Promise<OpenQuestion[]> {
  const mine = (await d.store.questions({ status: 'open', askedOfKey: v.person.key }))
    .filter((q) => q.askedOf?.key === v.person.key)
    .sort(oldestFirst);
  if (mine.length === 0) return [];

  const settings = await d.store.getSettings();
  const issues = [...new Set(mine.map((q) => q.issue))];
  const visible = new Set<string>();
  for (let i = 0; i < issues.length; i += ACCESS_READS_AT_ONCE) {
    const batch = issues.slice(i, i + ACCESS_READS_AT_ONCE);
    const briefs = await Promise.all(batch.map((k) => briefAsUser(d, k, PROOF_MSG.accessUnknownList)));
    briefs.forEach((b, k) => {
      if (b && (b.isSample || settings.activeProjects.includes(b.projectKey))) visible.add(batch[k]!);
    });
  }
  return mine.filter((q) => visible.has(q.issue)).map((q) => ({ issue: q.issue, question: q.text, askedAt: q.askedAt }));
}
