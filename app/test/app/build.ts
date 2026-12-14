// Data builders for the evaluation tests. Data only: no app logic.
import type {
  CommentSnap, EpicSnapshot, Evaluation, IssueSnap, LedgerInput, LedgerRow, Person, QuestionDraft, StoredQuestion, TestKey, TestStatus, Verdict, WorklogSnap,
} from '../../src/core/types';

export const ANA: Person = { key: 'acc-ana', name: 'Ana Ruiz' };
export const LUIS: Person = { key: 'acc-luis', name: 'Luis Soto' };

export function issue(key: string, o: Partial<IssueSnap> = {}): IssueSnap {
  return {
    id: `id-${key}`, key, type: 'Story', summary: `Summary of ${key}`, description: '', labels: [], components: [],
    status: 'In Progress', done: false, created: '2026-03-01T09:00:00.000Z', resolved: null, fixVersions: [],
    assignee: ANA, comments: [], worklogs: [], descriptionSource: { author: null, date: null }, ...o,
  };
}

export function snapshot(epicKey: string, issues: IssueSnap[], o: Partial<EpicSnapshot> = {}): EpicSnapshot {
  return {
    projectKey: epicKey.split('-')[0]!, isSample: false, company: 'Parcelwise Inc.', hoursRead: true, releases: [],
    epic: issue(epicKey, { type: 'Epic', summary: 'Route planner' }), issues, ...o,
  };
}

export function comment(id: string, body: string, created: string, o: Partial<CommentSnap> = {}): CommentSnap {
  return { id, author: ANA, created, updated: null, updateAuthor: null, body, byApp: false, ...o };
}

export function worklog(id: string, started: string, hours: number, author: Person = ANA, updated: string = started): WorklogSnap {
  return { id, author, started, seconds: Math.round(hours * 3600), updated };
}

export function question(id: number, issueKey: string, test: TestKey, askedAt: string, o: Partial<StoredQuestion> = {}): StoredQuestion {
  return {
    id, epic: 'PW-1500', issue: issueKey, test, text: `In ${issueKey}: question about ${test}?`, status: 'open', outcome: null,
    askedAt, askedOf: ANA, commentId: `c-q${id}`, ...o,
  };
}

/** An already verified evaluation. By default, all four tests are missing */
export function evaluation(verdict: Verdict, o: { shown?: TestKey[]; questions?: QuestionDraft[] } = {}): Evaluation {
  const status = (t: TestKey): TestStatus => (o.shown?.includes(t) ? 'shown' : 'missing');
  const tests = Object.fromEntries((['permitted_purpose', 'technological', 'uncertainty', 'experimentation'] as TestKey[])
    .map((t) => [t, { status: status(t), quote: null }])) as Evaluation['tests'];
  return { verdict, reason: `Reason for ${verdict}.`, evidence: [], tests, issues: [], questions: o.questions ?? [], infoSought: [], dropped: [] };
}

/** An already stored row. The hashes do not matter in these tests */
export function stored(id: number, r: LedgerInput): LedgerRow {
  return { ...r, id, n: id, capturedAt: '2026-12-08T00:00:00.000Z', contentHash: 'c', prevHash: 'p', rowHash: 'r' };
}
