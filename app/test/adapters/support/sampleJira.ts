// A fake Jira project (PW, empty) over FakeRest, with state: what createSample creates is stored and can
// be read back (search by label or by parent, ticket, comments and hours with their properties).
// The response shapes follow the documentation examples (see test/fixtures/jira/README.md).
import type { Call, FakeRest, Reply } from './fakeRest';

const SITE = 'https://your-domain.atlassian.net';
export const PROJECT = { id: '10020', key: 'PW', name: 'Parcelwise' };
export const TYPES = {
  epic: { id: '10040', name: 'Epic', subtask: false, hierarchyLevel: 1 },
  task: { id: '10041', name: 'Task', subtask: false, hierarchyLevel: 0 },
  story: { id: '10042', name: 'Story', subtask: false, hierarchyLevel: 0 },
  subtask: { id: '10043', name: 'Subtask', subtask: true, hierarchyLevel: -1 },
};
const APP_USER = { accountId: '712020:1a2b3c4d-app', accountType: 'app', displayName: 'Uncertainty Ledger', active: true };
const EPIC_NAME = 'customfield_10011';

interface Prop { key: string; value: unknown }
export interface StoredIssue { id: string; key: string; fields: Record<string, unknown>; properties: Record<string, unknown>; created: string }
export interface StoredComment { id: string; body: unknown; properties: Prop[]; created: string }
export interface StoredWorklog { id: string; started: string; timeSpentSeconds: number; comment: unknown; properties: Prop[] }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export class SampleJira {
  readonly issues: StoredIssue[] = [];
  readonly comments = new Map<string, StoredComment[]>();
  readonly worklogs = new Map<string, StoredWorklog[]>();
  /** Work types of the project */
  types: Any[] = [TYPES.epic, TYPES.task, TYPES.story, TYPES.subtask];
  /** After that many comments created, the next one fails with 500 (once) */
  failCommentAfter: number | null = null;
  /** Time tracking on: otherwise reading or creating hours fails */
  timeTracking = true;
  /** Jira does not allow assigning tickets to whoever loaded the sample */
  rejectAssignee = false;
  /** The project requires Epic Name when creating an epic */
  epicNameRequired = false;
  /** A ticket with that summary fails once inside the bulk */
  failBulkSummary: string | null = null;
  /** Bulk call number N (from 1) fails entirely with 503, once */
  failBulkCall: number | null = null;
  /** The comments page does not include the properties (expand=properties ignored) */
  hideCommentProperties = false;
  /** The comment list (/comment/list) does not return those comments either */
  commentListOmits = false;
  private bulkCalls = 0;
  private nextIssue = 10100;
  private nextComment = 20000;
  private nextWorklog = 30000;
  private tick = 0;

  constructor(private readonly rest: FakeRest) {
    rest
      .on('GET', `/rest/api/3/project/${PROJECT.key}?expand=issueTypes`, () => ({ body: { self: `${SITE}/rest/api/3/project/${PROJECT.id}`, ...PROJECT, projectTypeKey: 'software', simplified: true, issueTypes: this.types } }))
      .on('GET', `/rest/api/3/issue/createmeta/${PROJECT.id}/issuetypes/${TYPES.epic.id}?maxResults=200`, () => ({ body: { startAt: 0, maxResults: 200, total: 2, fields: [
        { fieldId: 'summary', key: 'summary', name: 'Summary', required: true, hasDefaultValue: false, operations: ['set'], schema: { type: 'string', system: 'summary' } },
        ...(this.epicNameRequired ? [{ fieldId: EPIC_NAME, key: EPIC_NAME, name: 'Epic Name', required: true, hasDefaultValue: false, operations: ['set'], schema: { type: 'string', custom: 'com.pyxis.greenhopper.jira:gh-epic-label', customId: 10011 } }] : []),
      ] } }))
      .on('POST', '/rest/api/3/issue/bulk', (c) => this.bulk(c))
      .on('POST', '/rest/api/3/search/jql', (c) => this.search(c))
      .on('PUT', /^\/rest\/api\/3\/issue\/\d+\/properties\/ul\.sample$/, (c) => {
        this.byId(c.path.split('/')[5]!).properties['ul.sample'] = c.body;
        return { status: 200 };
      })
      .on('GET', /^\/rest\/api\/3\/issue\/[^/?]+\?fields=/, (c) => {
        const i = this.byKeyOrId(c.path.split('/')[5]!.split('?')[0]!);
        return i ? { body: this.raw(i) } : { status: 404, body: { errorMessages: ['Issue does not exist or you do not have permission to see it.'] } };
      })
      .on('GET', /^\/rest\/api\/3\/issue\/\d+\/comment\?/, (c) => {
        const list = this.comments.get(c.path.split('/')[5]!) ?? [];
        const shown = list.map((x) => this.rawComment(x)).map((x: Any) => (this.hideCommentProperties ? { ...x, properties: undefined } : x));
        return { body: { comments: shown, startAt: 0, maxResults: 100, total: list.length } };
      })
      .on('POST', '/rest/api/3/comment/list?expand=properties', (c) => {
        const ids = ((c.body as Any).ids as number[]).map(String);
        const all = [...this.comments.values()].flat().filter((x) => ids.includes(x.id));
        const values = this.commentListOmits ? [] : all.map((x) => this.rawComment(x));
        return { body: { isLast: true, maxResults: 50, startAt: 0, total: values.length, values } };
      })
      .on('POST', /^\/rest\/api\/3\/issue\/\d+\/comment$/, (c) => this.addComment(c))
      .on('GET', /^\/rest\/api\/3\/issue\/\d+\/worklog\?/, (c) => {
        if (!this.timeTracking) return { status: 400, body: { errorMessages: ['Time tracking is disabled.'] } };
        const list = this.worklogs.get(c.path.split('/')[5]!) ?? [];
        return { body: { worklogs: list.map((w) => ({ ...w, author: APP_USER, updated: w.started })), startAt: 0, maxResults: 1000, total: list.length } };
      })
      .on('POST', /^\/rest\/api\/3\/issue\/\d+\/worklog\?/, (c) => {
        if (!this.timeTracking) return { status: 400, body: { errorMessages: ['Time tracking is disabled.'] } };
        const id = c.path.split('/')[5]!;
        const b = c.body as Any;
        const w: StoredWorklog = { id: String(this.nextWorklog++), started: b.started, timeSpentSeconds: b.timeSpentSeconds, comment: b.comment, properties: b.properties ?? [] };
        this.worklogs.set(id, [...(this.worklogs.get(id) ?? []), w]);
        return { status: 201, body: { ...w, issueId: id, author: APP_USER } };
      });
  }

  // ---- what the tests inspect
  refOf(i: StoredIssue): string { return (i.properties['ul.sample'] as { ref: string }).ref; }
  byRef(ref: string): StoredIssue[] { return this.issues.filter((i) => this.refOf(i) === ref); }
  byId(id: string): StoredIssue { return this.issues.find((i) => i.id === id)!; }
  byKeyOrId(k: string): StoredIssue | undefined { return this.issues.find((i) => i.id === k || i.key === k); }
  commentsOf(ref: string): StoredComment[] { return this.comments.get(this.byRef(ref)[0]!.id) ?? []; }
  worklogsOf(ref: string): StoredWorklog[] { return this.worklogs.get(this.byRef(ref)[0]!.id) ?? []; }
  totalComments(): number { return [...this.comments.values()].reduce((n, l) => n + l.length, 0); }

  // ---- the REST
  private stamp(): string {
    this.tick++;
    return `2026-12-09T14:${String(Math.floor(this.tick / 60)).padStart(2, '0')}:${String(this.tick % 60).padStart(2, '0')}.000+0000`;
  }

  private bulk(c: Call): Reply {
    if (++this.bulkCalls === this.failBulkCall) {
      this.failBulkCall = null;
      return { status: 503, body: { errorMessages: ['Service unavailable'] } };
    }
    const updates = (c.body as Any).issueUpdates as Any[];
    const issues: Any[] = [];
    const errors: Any[] = [];
    for (const [k, u] of updates.entries()) {
      const f = u.fields;
      const fail = (field: string, msg: string) => errors.push({ status: 400, elementErrors: { errorMessages: [], errors: { [field]: msg }, status: 400 }, failedElementNumber: k });
      if (f.parent?.key && !this.issues.some((i) => i.key === f.parent.key)) { fail('parent', `Parent ${f.parent.key} does not exist.`); continue; }
      if (this.rejectAssignee && f.assignee) { fail('assignee', `User '${f.assignee.id}' cannot be assigned issues.`); continue; }
      if (this.epicNameRequired && f.issuetype.id === TYPES.epic.id && !f[EPIC_NAME]) { fail(EPIC_NAME, 'Epic Name is required.'); continue; }
      if (this.failBulkSummary === f.summary) { this.failBulkSummary = null; fail('summary', 'Something went wrong.'); continue; }
      const id = String(this.nextIssue++);
      const key = `${PROJECT.key}-${this.issues.length + 1}`;
      const props = Object.fromEntries(((u.properties ?? []) as Prop[]).map((p) => [p.key, p.value]));
      this.issues.push({ id, key, fields: f, properties: props, created: this.stamp() });
      issues.push({ id, key, self: `${SITE}/rest/api/3/issue/${id}` });
    }
    if (issues.length === 0) return { status: 400, body: { issues: [], errors } };
    return { status: 201, body: { issues, errors } };
  }

  private search(c: Call): Reply {
    const b = c.body as Any;
    let found: StoredIssue[];
    const labelsOf = (i: StoredIssue): string[] => (i.fields.labels as string[]) ?? [];
    const byLabel = /^project = (\d+) AND labels = "ul-sample" ORDER BY key ASC$/.exec(b.jql);
    const byRefLabels = /^project = (\d+) AND labels in \((.+)\) ORDER BY key ASC$/.exec(b.jql);
    const byParent = /^parent = (\d+) ORDER BY key ASC$/.exec(b.jql);
    if (byLabel && byLabel[1] === PROJECT.id) found = this.issues.filter((i) => labelsOf(i).includes('ul-sample'));
    else if (byRefLabels && byRefLabels[1] === PROJECT.id) {
      const wanted = byRefLabels[2]!.split(', ').map((l) => l.replace(/^"|"$/g, ''));
      found = this.issues.filter((i) => labelsOf(i).some((l) => wanted.includes(l)));
    } else if (byParent) {
      const parent = this.byId(byParent[1]!);
      found = this.issues.filter((i) => (i.fields.parent as { key?: string } | undefined)?.key === parent.key);
    } else return { status: 400, body: { errorMessages: [`FakeJira: unexpected jql ${b.jql}`] } };
    return { body: { isLast: true, issues: found.map((i) => this.raw(i)) } };
  }

  private addComment(c: Call): Reply {
    if (this.failCommentAfter !== null && this.totalComments() >= this.failCommentAfter) {
      this.failCommentAfter = null;
      return { status: 500, body: { errorMessages: ['Internal server error'] } };
    }
    const id = c.path.split('/')[5]!;
    const b = c.body as Any;
    const x: StoredComment = { id: String(this.nextComment++), body: b.body, properties: b.properties ?? [], created: this.stamp() };
    this.comments.set(id, [...(this.comments.get(id) ?? []), x]);
    return { status: 201, body: { ...this.rawComment(x), properties: undefined } };
  }

  private rawComment(x: StoredComment): Any {
    return { self: `${SITE}/rest/api/3/comment/${x.id}`, id: x.id, author: APP_USER, updateAuthor: APP_USER, body: x.body, created: x.created, updated: x.created, jsdPublic: true, properties: x.properties };
  }

  private typeById(id: string): Any {
    return this.types.find((t) => t.id === id) ?? { id, name: 'Unknown', hierarchyLevel: 0 };
  }

  /** A ticket as GET issue and the search return it */
  raw(i: StoredIssue): Any {
    const f = i.fields as Any;
    const parent = f.parent?.key ? this.byKeyOrId(f.parent.key) : undefined;
    return {
      expand: '', id: i.id, self: `${SITE}/rest/api/3/issue/${i.id}`, key: i.key, properties: { ...i.properties },
      fields: {
        summary: f.summary, description: f.description, issuetype: this.typeById(f.issuetype.id),
        project: { id: PROJECT.id, key: PROJECT.key, name: PROJECT.name, projectTypeKey: 'software', simplified: true },
        status: { name: 'To Do', id: '10000', statusCategory: { id: 2, key: 'new', colorName: 'blue-gray', name: 'To Do' } },
        labels: f.labels ?? [], components: [], created: i.created, resolutiondate: null, fixVersions: [],
        assignee: f.assignee ? { accountId: f.assignee.id, displayName: 'Demo Admin', accountType: 'atlassian', active: true } : null,
        security: null,
        ...(parent ? { parent: { id: parent.id, key: parent.key, self: `${SITE}/rest/api/3/issue/${parent.id}`, fields: { summary: (parent.fields as Any).summary, issuetype: this.typeById((parent.fields as Any).issuetype.id) } } } : {}),
        subtasks: [],
      },
    };
  }
}
