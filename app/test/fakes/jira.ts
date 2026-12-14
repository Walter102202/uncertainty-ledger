// JiraPort fake: a minimal in-memory Jira. The epics loaded with setEpic are the truth:
// the comments the app or the user posts are added to the ticket, so the next evaluation reads them.
import type { Clock, JiraPort, SampleProgress } from '../../src/ports';
import type { CommentSnap, EpicSnapshot, IssueBrief, IssueSnap, Person, QuestionDraft, Viewer } from '../../src/core/types';
import { Faults } from './faults';

/** Author of the comments the app posts */
export const APP_PERSON: Person = { key: 'app:uncertainty-ledger', name: 'Uncertainty Ledger' };
/** The viewer, unless the test says otherwise */
export const DEFAULT_USER: Person = { key: 'acc-user', name: 'Test User' };

export interface PostedQuestion { issueKey: string; mention: Person | null; qs: QuestionDraft[]; id: string; created: string }
export interface PostedAnswer { issueKey: string; text: string; opId: string; id: string; created: string; author: Person }
export interface ProjectInfo { key: string; name: string; hasEpicType: boolean }

const copy = <T>(v: T): T => structuredClone(v);
const projectOf = (key: string): string => key.split('-')[0] ?? key;

export class FakeJira implements JiraPort {
  /** jira.faults.fail('getEpicSnapshot') makes the next read throw; { after: true } on postAnswerComment simulates a lost response */
  readonly faults = new Faults();
  /** Live epics, by epic key. They can be changed by hand; getEpicSnapshot returns copies */
  readonly epics = new Map<string, EpicSnapshot>();
  /** Tickets that left every epic (moveIssue(key, null)) */
  readonly looseIssues = new Map<string, { projectKey: string; isSample: boolean; issue: IssueSnap }>();
  /** IssueBrief forced by key: they win over what is derived from the epics */
  readonly briefs = new Map<string, IssueBrief>();
  /** Keys of tickets the viewer cannot see (getIssueBrief 'user' gives null) */
  readonly hiddenFromUser = new Set<string>();
  /** Keys of tickets where the viewer cannot comment */
  readonly cannotComment = new Set<string>();
  /** Ids of comments the viewer does not see: restricted to a group or role (visibleComments leaves them out) */
  readonly restrictedComments = new Set<string>();
  /** What postQuestionComment posted, in order */
  readonly questionComments: PostedQuestion[] = [];
  /** What postAnswerComment posted, in order */
  readonly answerComments: PostedAnswer[] = [];
  /** null: derived from the known epics and tickets */
  projects: ProjectInfo[] | null = null;
  /** Refs that createSample creates, in order. They can be taken from PARCELWISE */
  sampleRefs: string[] = ['planner', 'planner/1', 'planner/2', 'chat', 'chat/1', 'chat/2', 'eta', 'eta/1', 'eta/2'];
  /** Refs of the comments createSample creates */
  sampleCommentRefs: string[] = [];
  /** If it is a number, createSample is cut off (throws) after creating that many tickets in that call; then it goes back to null */
  sampleInterruptAfter: number | null = null;
  /** Every ticket createSample created, in order: used to check there were no duplicates */
  readonly sampleCreated: { projectKey: string; ref: string; key: string; id: string }[] = [];
  /** Called when createSample ends, for example to load the created sample epics with setEpic */
  onSampleFinished: ((projectKey: string, p: SampleProgress) => void) | null = null;

  private viewerPatch: Partial<Viewer> = {};
  private nextComment = 10001;
  private nextIssue = 100;

  constructor(readonly clock: Clock) {}

  // ---- setup
  setEpic(s: EpicSnapshot): this { this.epics.set(s.epic.key, copy(s)); return this; }
  setBrief(b: IssueBrief): this { this.briefs.set(b.key, copy(b)); return this; }
  /** Changes parts of the viewer. Without `projects`, it sees every known project */
  setViewer(v: Partial<Viewer>): this { this.viewerPatch = { ...this.viewerPatch, ...copy(v) }; return this; }

  /** The live ticket (epic, child or loose), to change it by hand. Throws if it does not exist */
  issue(keyOrId: string): IssueSnap {
    const found = this.locate(keyOrId);
    if (!found) throw new Error(`FakeJira: unknown issue ${keyOrId}`);
    return found.issue;
  }

  /** New human comment (date: the clock). Returns the saved comment */
  addComment(issueKey: string, c: { author: Person; body: string; created?: string; byApp?: boolean }): CommentSnap {
    const comment: CommentSnap = { id: String(this.nextComment++), author: copy(c.author), created: c.created ?? this.clock.now(), updated: null, updateAuthor: null, body: c.body, byApp: c.byApp ?? false };
    this.issue(issueKey).comments.push(comment);
    return copy(comment);
  }
  /** Edits a comment: changes the text, `updated` (the clock) and `updateAuthor` */
  editComment(issueKey: string, commentId: string, body: string, by?: Person, at?: string): void {
    const c = this.issue(issueKey).comments.find((x) => x.id === commentId);
    if (!c) throw new Error(`FakeJira: unknown comment ${commentId} on ${issueKey}`);
    c.body = body;
    c.updated = at ?? this.clock.now();
    c.updateAuthor = copy(by ?? c.author);
  }
  deleteComment(issueKey: string, commentId: string): void {
    const i = this.issue(issueKey);
    i.comments = i.comments.filter((x) => x.id !== commentId);
  }
  /** Takes a ticket out of its epic and puts it in another, or leaves it loose with null */
  moveIssue(issueKey: string, toEpic: string | null): void {
    const found = this.locate(issueKey);
    if (!found) throw new Error(`FakeJira: unknown issue ${issueKey}`);
    const { issue } = found;
    if (found.epic) found.epic.issues = found.epic.issues.filter((i) => i.key !== issue.key);
    this.looseIssues.delete(issue.key);
    this.briefs.delete(issue.key);
    if (toEpic === null) {
      this.looseIssues.set(issue.key, { projectKey: found.projectKey, isSample: found.isSample, issue });
    } else {
      const target = this.epics.get(toEpic);
      if (!target) throw new Error(`FakeJira: unknown epic ${toEpic}`);
      target.issues.push(issue);
    }
  }

  // ---- JiraPort
  viewer(): Promise<Viewer> {
    return this.faults.run('viewer', () => this.currentViewer());
  }

  getIssueBrief(issueKey: string, as: 'user' | 'app'): Promise<IssueBrief | null> {
    return this.faults.run('getIssueBrief', () => {
      const b = this.brief(issueKey);
      if (b === null) return null;
      if (as === 'user' && (this.hiddenFromUser.has(b.key) || !this.currentViewer().projects.includes(b.projectKey))) return null;
      return b;
    });
  }

  /** The same rules as getIssueBrief(…, 'user'), in one go. Returns only requested keys, with each key as it was requested */
  visibleIssues(issueKeys: string[]): Promise<Set<string>> {
    return this.faults.run('visibleIssues', () => {
      const viewer = this.currentViewer();
      return new Set(issueKeys.filter((k) => {
        const b = this.brief(k);
        return b !== null && b.key === k && !this.hiddenFromUser.has(b.key) && viewer.projects.includes(b.projectKey);
      }));
    });
  }

  /** Like getIssueBrief(…, 'user') and then the ticket comments, without the restricted ones. A ticket with no snapshot has no comments */
  visibleComments(issueKey: string): Promise<Set<string>> {
    return this.faults.run('visibleComments', () => {
      const b = this.brief(issueKey);
      if (b === null || this.hiddenFromUser.has(b.key) || !this.currentViewer().projects.includes(b.projectKey)) return new Set<string>();
      return new Set((this.locate(issueKey)?.issue.comments ?? []).map((c) => c.id).filter((id) => !this.restrictedComments.has(id)));
    });
  }

  getEpicSnapshot(epicKey: string): Promise<EpicSnapshot> {
    return this.faults.run('getEpicSnapshot', () => {
      const s = this.epics.get(epicKey);
      if (!s) throw new Error(`FakeJira: epic ${epicKey} not found`);
      return copy(s);
    });
  }

  postQuestionComment(issueKey: string, mention: Person | null, qs: QuestionDraft[]): Promise<{ id: string; created: string }> {
    return this.faults.run('postQuestionComment', () => {
      const id = String(this.nextComment++);
      const created = this.clock.now();
      this.questionComments.push(copy({ issueKey, mention, qs, id, created }));
      this.locate(issueKey)?.issue.comments.push({ id, author: copy(APP_PERSON), created, updated: null, updateAuthor: null, body: qs.map((q) => q.text).join('\n'), byApp: true });
      return { id, created };
    });
  }

  postAnswerComment(issueKey: string, text: string, opId: string): Promise<{ id: string; created: string; author: Person }> {
    return this.faults.run('postAnswerComment', () => {
      const id = String(this.nextComment++);
      const created = this.clock.now();
      const author = this.currentViewer().person;
      this.answerComments.push(copy({ issueKey, text, opId, id, created, author }));
      this.locate(issueKey)?.issue.comments.push({ id, author: copy(author), created, updated: null, updateAuthor: null, body: text, byApp: false });
      return { id, created, author: copy(author) };
    });
  }

  findCommentByOp(issueKey: string, opId: string): Promise<{ id: string; created: string; author: Person } | null> {
    return this.faults.run('findCommentByOp', () => {
      const a = this.answerComments.find((x) => x.issueKey === issueKey && x.opId === opId);
      return a ? { id: a.id, created: a.created, author: copy(a.author) } : null;
    });
  }

  listProjects(): Promise<ProjectInfo[]> {
    return this.faults.run('listProjects', () => {
      const visible = new Set(this.currentViewer().projects);
      const all = this.projects ?? this.knownProjectKeys().map((key) => ({ key, name: key, hasEpicType: true }));
      return all.filter((p) => visible.has(p.key)).map(copy);
    });
  }

  createSample(projectKey: string, _assignee: Person, done: SampleProgress, save: (p: SampleProgress) => Promise<void>): Promise<SampleProgress> {
    return this.faults.run('createSample', async () => {
      const p = copy(done);
      let created = 0;
      for (const ref of this.sampleRefs) {
        if (p.issues[ref]) continue;
        if (this.sampleInterruptAfter !== null && created >= this.sampleInterruptAfter) {
          this.sampleInterruptAfter = null;
          throw new Error('FakeJira: createSample interrupted');
        }
        const n = this.nextIssue++;
        const issue = { key: `${projectKey}-${n}`, id: String(20000 + n) };
        p.issues[ref] = issue;
        this.sampleCreated.push({ projectKey, ref, ...issue });
        created++;
        await save(copy(p));
      }
      for (const ref of this.sampleCommentRefs) {
        if (p.comments[ref]) continue;
        p.comments[ref] = String(this.nextComment++);
        await save(copy(p));
      }
      p.finished = true;
      await save(copy(p));
      this.onSampleFinished?.(projectKey, copy(p));
      return p;
    });
  }

  // ---- internal
  private currentViewer(): Viewer {
    return copy({
      person: this.viewerPatch.person ?? DEFAULT_USER,
      isAdmin: this.viewerPatch.isAdmin ?? true,
      projects: this.viewerPatch.projects ?? this.knownProjectKeys(),
    });
  }

  private knownProjectKeys(): string[] {
    const keys = new Set<string>();
    for (const s of this.epics.values()) keys.add(s.projectKey);
    for (const l of this.looseIssues.values()) keys.add(l.projectKey);
    for (const b of this.briefs.values()) keys.add(b.projectKey);
    for (const p of this.projects ?? []) keys.add(p.key);
    return [...keys];
  }

  private locate(keyOrId: string): { issue: IssueSnap; epic: EpicSnapshot | null; epicKey: string | null; projectKey: string; isSample: boolean } | null {
    const match = (i: IssueSnap) => i.key === keyOrId || i.id === keyOrId;
    for (const s of this.epics.values()) {
      if (match(s.epic)) return { issue: s.epic, epic: null, epicKey: s.epic.key, projectKey: s.projectKey, isSample: s.isSample };
      const child = s.issues.find(match);
      if (child) return { issue: child, epic: s, epicKey: s.epic.key, projectKey: s.projectKey, isSample: s.isSample };
    }
    for (const l of this.looseIssues.values()) if (match(l.issue)) return { issue: l.issue, epic: null, epicKey: null, projectKey: l.projectKey, isSample: l.isSample };
    return null;
  }

  private brief(keyOrId: string): IssueBrief | null {
    for (const b of this.briefs.values()) if (b.key === keyOrId || b.id === keyOrId) return copy(b);
    const f = this.locate(keyOrId);
    if (!f) return null;
    return {
      id: f.issue.id, key: f.issue.key, epicKey: f.epicKey, projectKey: f.projectKey || projectOf(f.issue.key), done: f.issue.done,
      isSample: f.isSample, assignee: copy(f.issue.assignee), canComment: !this.cannotComment.has(f.issue.key),
    };
  }
}
