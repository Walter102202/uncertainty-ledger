// The app's contract.
// Dates: ISO 8601 text in UTC. Money: whole cents.

export type Verdict = 'proof_on_file' | 'routine' | 'needs_answer';
export type TestKey = 'permitted_purpose' | 'technological' | 'uncertainty' | 'experimentation';
export type TestStatus = 'shown' | 'missing' | 'not_applicable';
export type IssueRole = 'research' | 'support' | 'excluded';
export type LedgerKind = 'quote' | 'answer' | 'question' | 'hours' | 'link' | 'verdict' | 'confirmation';
export type RateClass = 'research' | 'supervision' | 'support';
export type Claim = 'unconfirmed' | 'confirmed' | 'withdrawn';
export type Mode = 'sample' | 'real';
export type EvalReason = 'event' | 'answer' | 'manual' | 'seed' | 'dirty' | 'links';

/** key: accountId in real data; 'sample:<slug>' in the sample data; 'case:unknown' in the frozen cases */
export interface Person { key: string; name: string }
/** Built by the server from the session. projects: keys of the Jira projects this person can see */
export interface Viewer { person: Person; isAdmin: boolean; projects: string[] }

// ---- what is read from Jira
/** byApp: a question or notice the app wrote. Comments the app loaded as sample data are NOT byApp: they carry their declared author */
export interface CommentSnap { id: string; author: Person; created: string; updated: string | null; updateAuthor: Person | null; body: string; byApp: boolean }
/** updated: date of the last change, as Jira gives it; it lets each revision of a worklog leave its own row */
export interface WorklogSnap { id: string; author: Person; started: string; seconds: number; updated: string }
/** Who wrote the current description and when: the creator and the creation date if it was never edited; the author and
 *  date of the last edit (Jira changelog) if it was edited. No data (unreadable changelog, frozen cases): null and null */
export interface DescriptionSource { author: Person | null; date: string | null }
export interface IssueSnap {
  id: string; key: string; type: string; summary: string; description: string;
  labels: string[]; components: string[]; status: string; done: boolean;
  created: string; resolved: string | null; fixVersions: string[];
  assignee: Person | null; comments: CommentSnap[]; worklogs: WorklogSnap[];
  descriptionSource: DescriptionSource;
}
/** issues: the epic's children and their subtasks, without those that have a security level. If a page is missing, the adapter throws: it never returns a partial read.
 *  hoursRead: false if Jira did not allow reading the hours (time tracking off); then worklogs is empty and what is stored is not touched */
export interface EpicSnapshot {
  projectKey: string; isSample: boolean; company: string | null; hoursRead: boolean;
  releases: { version: string; released: string; notes: string }[];
  epic: IssueSnap; issues: IssueSnap[];
}
export interface IssueBrief { id: string; key: string; epicKey: string | null; projectKey: string; done: boolean; isSample: boolean; assignee: Person | null; canComment: boolean }
/** A frozen case, in the format of the files in src/regression/cases/ */
export interface FrozenCase { id: string; company: string; product_releases: { version: string; released: string; notes: string }[]; epic: Record<string, unknown>; issues: Record<string, unknown>[] }

// ---- what the AI decides, already verified
/** id: 'comment:<id>@<creation or last edit date>' or 'issue:<id>:summary' or
 *  'issue:<id>:description@<DescriptionSource date>' ('issue:<id>:description' if that date is not known) */
export interface Source { kind: 'summary' | 'description' | 'comment'; id: string; author: Person | null; date: string | null }
export interface Quote { issue: string; text: string; source: Source }
export interface QuestionDraft { issue: string; test: TestKey; text: string }
export interface Evaluation {
  verdict: Verdict; reason: string;
  evidence: Quote[];                   // 1 to 4 sentences that support the result (with routine: those that show the routine work)
  tests: Record<TestKey, { status: TestStatus; quote: Quote | null }>;
  issues: { key: string; role: IssueRole; exclusionReason: string | null }[];
  questions: QuestionDraft[];          // 0 to 3; only with needs_answer
  infoSought: Quote[];                 // draft of column 49(f): quoted sentences only
  dropped: { issue: string; text: string }[];   // quotes that failed verification
}
export interface LinkedItem {
  issue: string; kind: 'pull_request' | 'deployment' | 'team'; id: string; title: string;
  state: string;                       // pull request: OPEN | MERGED | DECLINED | DRAFT | UNKNOWN
  detail: string | null;               // deployment: environment type
  url: string | null; author: string | null; date: string | null;
}

// ---- ledger
export interface LedgerInput {
  epic: string; issue: string; kind: LedgerKind; text: string; author: Person;
  jiraDate: string | null; sourceId: string; supersedes: number | null;
}
export interface LedgerRow extends LedgerInput { id: number; n: number; capturedAt: string; contentHash: string; prevHash: string; rowHash: string }
export interface Head { n: number; rowHash: string }

// ---- what is stored
export interface Rate { person: string; name: string; hourlyCostCents: number; rateClass: RateClass }
export interface HoursRow { epic: string; issue: string; worklogId: string; person: Person; started: string; seconds: number }
export interface Component {
  epic: string; projectKey: string; name: string; isSample: boolean;
  type49d: 'Product' | 'Process' | 'All Others';
  software49e: 'IUS' | 'DFS' | 'Non-IUS' | 'Excepted from IUS treatment' | null;
  verdict: Verdict | null; latest: Evaluation | null; inputHash: string | null; truncated: boolean;
  claim: Claim; withdrawnReason: string | null; confirmedBy: Person | null; confirmedAt: string | null;
  confirmedInputHash: string | null; infoSoughtApproved: string | null;
  state: 'idle' | 'queued' | 'evaluating' | 'error' | 'budget_day' | 'budget_total'; lastError: string | null;
}
export interface Settings {
  fiscalYear: number | null; entityName: string; ein: string; businessCode: string;
  activeProjects: string[]; financeAccountIds: string[];
}
export interface StoredQuestion {
  id: number; epic: string; issue: string; test: TestKey; text: string;
  status: 'open' | 'answered' | 'closed';        // open: no answer. answered: an answer arrived and still has to be evaluated
  outcome: 'resolved' | 'insufficient' | 'dropped' | null;   // on close. dropped: the result changed and the question no longer applies
  askedAt: string; askedOf: Person | null;
  commentId: string | null;                      // null: it could not be posted as a comment yet
}
export interface Job { id: number; kind: 'seed' | 'regression' | 'hours'; key: string; status: 'queued' | 'running' | 'done' | 'failed'; data: unknown; progress: string; error: string | null }
/** The consumer dispatches 'job' by Job.kind: seed → runSeedJob, hours → runHoursJob, regression → runRegressionItem */
export type QueueMsg = { t: 'evaluate'; epic: string; reason: EvalReason; requestId?: string } | { t: 'job'; jobId: number; item: number } | { t: 'migrate' } | { t: 'sweep' };

// ---- Section G
export interface Money { hours: number; researchCents: number | null; supervisionCents: number | null; supportCents: number | null; totalCents: number | null }
export interface SectionGRow extends Money {
  epic: string; name: string; type49d: Component['type49d']; software49e: Component['software49e']; infoSought: string;
  cumulativePct: number | null; state: 'proof' | 'needs_answer'; claim: Claim; records: number;
}
export interface SectionGInput { fiscalYear: number; mode: Mode; components: Component[]; hours: HoursRow[]; rates: Rate[]; records: Record<string, number> }
export interface SectionGTable {
  fiscalYear: number; mode: Mode; rows: SectionGRow[];
  aggregate: (Money & { count: number }) | null; total: Money;
  reportedPct: number | null; backedCents: number | null; waitingCents: number | null;
  notClaimed: { epic: string; name: string; hours: number; reason: string }[]; missingRates: string[];
}
export interface FrozenTable {
  id: number; fiscalYear: number; mode: Mode; at: string; by: Person;
  entity: { name: string; ein: string; businessCode: string };
  table: SectionGTable; heads: Record<string, Head>; sha256: string;
}

// ---- what the UI receives
export interface LedgerRowView { id: number; kind: LedgerKind; issue: string; text: string; author: string; date: string; shortHash: string; shortPrev: string; superseded: boolean }
export interface PanelView {
  state: 'no_epic' | 'inactive_project' | 'not_evaluated' | 'queued' | 'evaluating' | 'ready' | 'error' | 'budget_day' | 'budget_total' | 'paused';
  message: string | null; epic: { key: string; name: string } | null; verdict: Verdict | null; reason: string | null;
  tests: { key: TestKey; label: string; status: TestStatus; quote: string | null; source: string | null; backedBy: string | null }[];
  questions: { id: number; text: string; askedAt: string }[];
  canAnswer: boolean; sampleAnswer: string | null; isSample: boolean; truncated: boolean;
  ledger: LedgerRowView[]; links: LinkedItem[] | 'not_loaded' | 'unavailable'; hoursHint: string | null;
}
export interface LedgerView {
  setup: 'empty' | 'ready'; mode: Mode; hasSample: boolean; hasReal: boolean; isAdmin: boolean; fiscalYear: number; entityName: string;
  components: { epic: string; name: string; type49d: Component['type49d']; software49e: Component['software49e']; verdict: Verdict | null; state: Component['state']; inputHash: string | null; records: number; openQuestions: number;
                waitingFor: string | null; claim: Claim; confirmedLabel: string | null; canConfirm: boolean; needsReconfirm: boolean;
                routineQuote: string | null; infoSought: string }[];
  latest: LedgerRowView[]; chain: { ok: boolean; rows: number; brokenEpic: string | null };
}
export interface SectionGView {
  canSeeAmounts: boolean; table: SectionGTable;
  canFreeze: boolean; freezeNote: string | null;   // why the viewer cannot freeze, if they cannot
  freezeSha: string | null;                        // fingerprint of what would be frozen: the table with only what is confirmed and current, the entity and the last hash of each chain. null if the viewer cannot freeze (it also covers projects they do not see)
  frozen: { id: number; at: string; by: string; sha256: string } | null;
  pending: { epic: string; name: string; kind: 'needs_answer' | 'unconfirmed' | 'outdated_confirmation'; why: string; hours: number; totalCents: number | null }[];   // kind: why it is left out of the freeze (stable code). why: the same reason as text for the screen
}
export interface Breakdown { epic: string; issues: ({ key: string; role: IssueRole } & Money)[] }
export interface AdminView { settings: Settings; projects: { key: string; name: string }[]; people: { person: Person; hours: number; rate: Rate | null }[]; usage: { today: number; total: number } }

// ---- sample data
/** reporter: who wrote the description (simulated, like the comment authors); they wrote it when creating the ticket */
export interface SampleIssue { ref: string; type: 'Story' | 'Task' | 'Bug'; summary: string; description: string; reporter: Person; labels: string[];
  fixVersions: string[]; created: string; resolved: string;
  comments: { author: Person; created: string; body: string }[]; worklogs: { author: Person; started: string; hours: number }[] }
export interface SampleEpic { ref: 'planner' | 'chat' | 'eta'; summary: string; description: string; reporter: Person; labels: string[]; fixVersions: string[]; created: string; resolved: string; issues: SampleIssue[] }
export interface SampleDataset { fiscalYear: 2026; company: string; releases: EpicSnapshot['releases']; epics: SampleEpic[]; rates: Rate[];
  answerIssueRef: string; sampleAnswer: string; vagueAnswer: string }

// ---- diagnostics
export type Suite = 'frozen' | 'adversarial' | 'sample' | 'all';
export interface RegressionReport { model: string; prompt: 'original' | 'v2'; suite: Suite;
  runs: { hits: number; falseAlarms: number; failed: string[]; rescuedByVerifier: string[] }[];
  sample: { hits: number; of: number }; adversarial: { hits: number; of: number }; inputTokens: number; outputTokens: number; done: boolean }
export interface Diagnostics { models: { primary: string; fallback: string | null }; paused: boolean;
  usage: { evalToday: number; evalTotal: number; diagTotal: number; inputTokens: number; outputTokens: number };
  lastError: string | null; lastRegression: RegressionReport | null }
