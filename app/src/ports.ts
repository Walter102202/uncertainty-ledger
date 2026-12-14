// Ports.
import type {
  Component,
  Diagnostics,
  EpicSnapshot,
  EvalReason,
  Evaluation,
  FrozenTable,
  Head,
  HoursRow,
  IssueBrief,
  Job,
  LedgerInput,
  LedgerKind,
  LedgerRow,
  LinkedItem,
  Mode,
  Person,
  QuestionDraft,
  QueueMsg,
  Rate,
  Settings,
  StoredQuestion,
  Viewer,
} from './core/types';

export interface LlmPort {
  /** Returns the arguments of record_evaluation. Throws LlmError if the model did not call the function, was cut off for length, or does not exist. Never switches models on its own */
  run(req: { model: string; system: string; user: string; maxOutputTokens: number }): Promise<{ args: unknown; inputTokens: number; outputTokens: number }>;
  /** A single message, no function, text answer. Only for the regression baseline */
  runText(req: { model: string; prompt: string; maxOutputTokens: number }): Promise<{ text: string; inputTokens: number; outputTokens: number }>;
}
/** model_unavailable: the model does not exist or cannot be used. busy: Forge or the upstream service is rate limiting
 * (429, 503); it passes on its own. failed: any other failure */
export class LlmError extends Error { constructor(public kind: 'model_unavailable' | 'busy' | 'failed', message: string) { super(message); } }
export interface JiraPort {
  viewer(): Promise<Viewer>;                                       // the viewer of this screen or the person asking this question
  getIssueBrief(issueKey: string, as: 'user' | 'app'): Promise<IssueBrief | null>;   // null if it does not exist or cannot be seen; epicKey is its own key if it is already an epic
  getEpicSnapshot(epicKey: string): Promise<EpicSnapshot>;         // on sample tickets, applies the declared authors, dates and hours
  postQuestionComment(issueKey: string, mention: Person | null, qs: QuestionDraft[]): Promise<{ id: string; created: string }>;   // as the app
  postAnswerComment(issueKey: string, text: string, opId: string): Promise<{ id: string; created: string; author: Person }>;      // as the user; stores opId in the comment's ul.op property
  findCommentByOp(issueKey: string, opId: string): Promise<{ id: string; created: string; author: Person } | null>;               // the comment that carries that opId, if it was created
  listProjects(): Promise<{ key: string; name: string; hasEpicType: boolean }[]>;    // the ones the user can see
  visibleIssues(issueKeys: string[]): Promise<Set<string>>;        // as the user: of those keys, the ones the user can see today and that have no security level. Never throws: on error, empty
  visibleComments(issueKey: string): Promise<Set<string>>;         // as the user: ids of that ticket's comments the user can see today (the newest ones, up to a limit). Never throws: on error, empty
  createSample(projectKey: string, assignee: Person, done: SampleProgress, save: (p: SampleProgress) => Promise<void>): Promise<SampleProgress>;
}
export interface SampleProgress { issues: Record<string, { key: string; id: string }>; comments: Record<string, string>; finished: boolean }   // keyed by sample ref
export interface QueuePort { push(msg: QueueMsg, o: { delaySeconds: number; serialKey: string | null }): Promise<void> }   // serialKey: Forge never runs two messages with the same key at once
export interface GraphPort { linkedEvidence(issueId: string, issueKey: string): Promise<LinkedItem[] | 'unavailable'> }     // as the user
export interface Clock { now(): string; newId(): string }
export interface StorePort {
  getSettings(): Promise<Settings>;               saveSettings(patch: Partial<Settings>): Promise<void>;
  getComponent(epic: string): Promise<Component | null>;
  listComponents(mode: Mode): Promise<Component[]>;                upsertComponent(c: Component): Promise<void>;
  markQueued(epic: string, now: string): Promise<boolean>;         // false if there is already a pending request under 5 min old, and changes nothing; if true, sets state 'queued' (only that field, unless it is 'evaluating'); creates the project in 'queued' if it does not exist
  clearQueued(epic: string): Promise<void>;                        // deletes the pending request and, if the state is still 'queued', restores the state markQueued replaced (or 'idle' if it created the project)
  stalled(now: string): Promise<string[]>;                         // epics with pending work and no live lock: request older than 5 min, dirty, an answered question, or state queued/evaluating older than 16 min
  tryLockEpic(epic: string, token: string, now: string): Promise<boolean>;   // the lock expires after 16 min; taking it clears the pending-request mark
  unlockEpic(epic: string, token: string): Promise<{ dirty: boolean }>;      // only releases if the token owns the lock
  markDirty(epic: string): Promise<void>;
  addEvaluation(e: { epic: string; at: string; model: string; reason: EvalReason; inputHash: string; evaluation: Evaluation; inputTokens: number; outputTokens: number }): Promise<number>;
  appendLedger(row: LedgerInput, capturedAt: string): Promise<LedgerRow>;    // if a row with the same (epic, kind, sourceId, contentHash) already exists, returns that one
  findLedger(q: { epic?: string; issue?: string; kind?: LedgerKind; sourceId?: string; limit?: number }): Promise<LedgerRow[]>;
  ledgerCounts(): Promise<Record<string, number>>;                 heads(): Promise<Record<string, Head>>;      // last row of each chain, today
  frozenHeads(): Promise<Record<string, Head[]>>;                  // the hashes each frozen table stored
  replaceHours(epic: string, rows: HoursRow[]): Promise<void>;     listHours(fiscalYear: number, mode: Mode): Promise<HoursRow[]>;
  listRates(): Promise<Rate[]>;                                    upsertRates(rates: Rate[]): Promise<void>;
  questions(q: { epic?: string; issue?: string; status?: StoredQuestion['status']; askedOfKey?: string }): Promise<StoredQuestion[]>;
  addQuestion(q: Omit<StoredQuestion, 'id'>): Promise<number>;     updateQuestion(id: number, patch: Partial<StoredQuestion>): Promise<void>;
  upsertLinks(epic: string, issue: string, items: LinkedItem[]): Promise<LinkedItem[]>;    // stores them under that epic; returns the ones it did not have yet; never deletes
  getLinks(epic: string): Promise<LinkedItem[]>;
  saveFrozen(f: Omit<FrozenTable, 'id'>): Promise<number>;         getFrozen(id: number): Promise<FrozenTable | null>;
  latestFrozen(fiscalYear: number, mode: Mode): Promise<FrozenTable | null>;
  reserveUsage(day: string, bucket: 'eval' | 'diag' | 'selftest'): Promise<'ok' | 'day' | 'total'>;   // adds 1 only if no limit of that group would be exceeded, in a single statement
  addTokens(day: string, inTok: number, outTok: number): Promise<void>;
  usageSummary(day: string): Promise<Diagnostics['usage']>;
  reserveOp(opId: string): Promise<{ fresh: true } | { fresh: false; result: unknown | null }>;   finishOp(opId: string, result: unknown): Promise<void>;
  // data, result and the reserveOp results are stored as JSON: a date comes back as text and an undefined disappears
  createJobOnce(kind: Job['kind'], key: string, data: unknown): Promise<{ id: number; created: boolean }>;
  getJob(id: number): Promise<Job | null>;                         updateJob(id: number, patch: Partial<Job>): Promise<void>;
  claimJobItem(jobId: number, item: number): Promise<boolean>;     // false if another delivery of the same message already took that item
  saveJobItem(jobId: number, item: number, result: unknown): Promise<void>;  listJobItems(jobId: number): Promise<{ item: number; result: unknown }[]>;
}
export interface Deps { llm: LlmPort; jira: JiraPort; store: StorePort; queue: QueuePort; graph: GraphPort; clock: Clock }
