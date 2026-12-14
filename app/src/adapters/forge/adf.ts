// From Jira REST responses to what the core reads. Pure functions: they do not call Jira.
// - adfToText: the ADF body of a ticket or comment, as readable plain text (one line per block).
// - mapIssue: a ticket with its comments and hours already read → IssueSnap, with dates in UTC.
// Rules it applies:
// - A comment restricted to a group or role, or a Service Management internal note (jsdPublic false), is left out:
//   every quote comes from something anyone who sees the project can see. A restricted worklog is left out too.
// - byApp: only this app's question (author of type app and property ul.q). A comment from another integration is not byApp.
// - On sample tickets (property ul.sample) the type, dates, status, versions and hours declared in the sample data
//   are applied, just as sampleToSnapshot builds them. Comments the app loaded (property ul.sample with their
//   number) carry their declared author and date, without the "Sample · …" header, and byApp false. Every other
//   comment, such as the judge's answer, carries its real author and date. The description the app loaded carries the
//   declared author and date; if someone changed it in Jira, those of that edit.
import type { CommentSnap, DescriptionSource, IssueSnap, Person, WorklogSnap } from '../../core/types';
import { PARCELWISE, sampleToSnapshot } from '../../core/sample/parcelwise';

/** Property of the tickets and comments the sample data loaded: { ref } on tickets, { ref, n } on comments and hours; the epic adds issueIds */
export const SAMPLE_PROP = 'ul.sample';
/** Property of the answer comment: { opId } */
export const OP_PROP = 'ul.op';
/** Property of the questions the app posts: { v: 1 } */
export const QUESTION_PROP = 'ul.q';
export const SAMPLE_LABEL = 'ul-sample';
export const SAMPLE_REF_LABEL = 'ul-ref-';
/** First paragraph of each sample comment: `Sample · <author> · <date>` */
export const SAMPLE_HEADER = 'Sample · ';

// ---- raw REST v3 shapes (only what is read)
export interface RawUser { accountId?: string; displayName?: string; accountType?: string }
export interface RawProp { key: string; value: unknown }
export type RawProps = RawProp[] | Record<string, unknown> | undefined;
export interface RawComment {
  id: string | number; author?: RawUser; updateAuthor?: RawUser; body?: unknown;
  created: string; updated?: string; visibility?: unknown; jsdPublic?: boolean; properties?: RawProps;
}
export interface RawWorklog { id: string | number; author?: RawUser; started: string; timeSpentSeconds: number; updated?: string; visibility?: unknown; properties?: RawProps }
export interface RawIssueType { id?: string; name?: string; subtask?: boolean; hierarchyLevel?: number }
export interface RawIssue {
  id: string | number; key: string; properties?: RawProps;
  fields?: {
    summary?: string; description?: unknown; issuetype?: RawIssueType;
    project?: { id?: string; key?: string; name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    labels?: string[]; components?: { name?: string }[]; created?: string; resolutiondate?: string | null;
    fixVersions?: { name?: string }[]; assignee?: RawUser | null; security?: unknown;
    creator?: RawUser | null; reporter?: RawUser | null;
    parent?: { id?: string; key?: string; fields?: { issuetype?: RawIssueType } };
    subtasks?: { id?: string; key?: string }[];
    comment?: { comments?: RawComment[] };
  };
}

// ---- ADF → text
interface Node { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Node[] }

const INLINE = new Set(['text', 'hardBreak', 'mention', 'emoji', 'inlineCard', 'status', 'date', 'mediaInline', 'placeholder', 'inlineExtension']);
const MEDIA = new Set(['mediaSingle', 'mediaGroup', 'media', 'mediaInline']);

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

function inline(nodes: Node[] | undefined): string {
  return (nodes ?? []).map(inlineNode).join('');
}

function inlineNode(n: Node): string {
  const a = n.attrs ?? {};
  switch (n.type) {
    case 'text': return n.text ?? '';
    case 'hardBreak': return '\n';
    case 'mention': {
      const t = str(a.text);
      return t ? (t.startsWith('@') ? t : `@${t}`) : '@user';
    }
    case 'emoji': return str(a.text) || str(a.shortName);
    case 'inlineCard': return str(a.url);
    case 'status': return str(a.text);
    case 'date': {
      const ms = Number(a.timestamp);
      return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';
    }
    case 'mediaInline': return '';
    default: return n.content ? inline(n.content) : n.text ?? '';
  }
}

function blocks(nodes: Node[] | undefined, indent: string): string[] {
  return (nodes ?? []).flatMap((n) => block(n, indent));
}

function listItem(li: Node, indent: string, marker: string): string[] {
  const out: string[] = [];
  for (const [k, c] of (li.content ?? []).entries()) {
    if (k === 0 && (c.type === 'paragraph' || c.type === 'heading')) out.push(indent + marker + inline(c.content));
    else out.push(...block(c, indent + '  '));
  }
  return out.length > 0 ? out : [indent + marker.trimEnd()];
}

function block(n: Node, indent: string): string[] {
  switch (n.type) {
    case 'paragraph':
    case 'heading':
      return [indent + inline(n.content)];
    case 'bulletList':
      return (n.content ?? []).flatMap((li) => listItem(li, indent, '- '));
    case 'orderedList': {
      const start = Number(n.attrs?.order ?? 1) || 1;
      return (n.content ?? []).flatMap((li, k) => listItem(li, indent, `${start + k}. `));
    }
    case 'taskList':
      return (n.content ?? []).flatMap((t) => (t.type === 'taskItem'
        ? [indent + (t.attrs?.state === 'DONE' ? '[x] ' : '[ ] ') + inline(t.content)]
        : block(t, indent)));
    case 'codeBlock':
      return inline(n.content).split('\n').map((l) => indent + l);
    case 'blockquote':
      return blocks(n.content, '').map((l) => `${indent}> ${l}`);
    case 'rule':
      return [`${indent}---`];
    case 'table':
      return (n.content ?? []).map((row) => indent + (row.content ?? []).map((cell) => blocks(cell.content, '').join(' ')).join(' | '));
    case 'expand':
    case 'nestedExpand': {
      // The title of a collapsible section shows even when it is closed
      const title = str(n.attrs?.title);
      return [...(title ? [indent + title] : []), ...blocks(n.content, indent)];
    }
    case 'mediaSingle':
    case 'mediaGroup':
      // The file has no text; its caption does
      return (n.content ?? []).filter((c) => c.type === 'caption').map((c) => indent + inline(c.content));
    case 'blockCard':
    case 'embedCard':
      return str(n.attrs?.url) ? [indent + str(n.attrs?.url)] : [];
    default:
      if (n.type && MEDIA.has(n.type)) return [];
      if (n.content) return n.content.every((c) => c.type && INLINE.has(c.type)) ? [indent + inline(n.content)] : blocks(n.content, indent);
      if (n.type && INLINE.has(n.type)) return [indent + inlineNode(n)];
      return n.text ? [indent + n.text] : [];
  }
}

/** The text of an ADF document: one line per paragraph, heading, list item or table row. Plain text stays as it is */
export function adfToText(doc: unknown): string {
  if (doc === null || doc === undefined) return '';
  if (typeof doc === 'string') return doc;
  const n = doc as Node;
  return (n.type === 'doc' ? blocks(n.content, '') : block(n, '')).join('\n');
}

/** An ADF document with one paragraph per line (empty lines become empty paragraphs) */
export function textToAdf(text: string): { type: 'doc'; version: 1; content: object[] } {
  const content = text.split(/\r?\n/).map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }));
  return { type: 'doc', version: 1, content };
}

// ---- dates
/** Jira date (`2026-04-13T10:00:00.000-0300`) → ISO 8601 in UTC. Throws if it cannot be read */
export function toIso(d: string): string {
  const t = Date.parse(d.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (Number.isNaN(t)) throw new Error(`Unreadable Jira date: ${d}`);
  return new Date(t).toISOString();
}

/** ISO 8601 → the format Jira expects for the start of a worklog (`2026-04-07T13:30:00.000+0000`) */
export function toJiraDate(iso: string): string {
  return toIso(iso).replace('Z', '+0000');
}

// ---- people and properties
const UNKNOWN: Person = { key: 'unknown', name: 'Unknown user' };

export function personOf(u: RawUser | null | undefined): Person {
  return u?.accountId ? { key: u.accountId, name: u.displayName ?? u.accountId } : { ...UNKNOWN };
}

/** Entity properties: Jira gives them as an array [{ key, value }] on comments and hours, and as a map on tickets */
export function propsOf(p: RawProps): Map<string, unknown> {
  if (!p) return new Map();
  if (Array.isArray(p)) return new Map(p.map((x) => [x.key, x.value]));
  return new Map(Object.entries(p));
}

/** The sample mark of a ticket, comment or worklog, if it has one */
export function sampleMarkOf(p: RawProps): { ref: string; n: number | null; issueIds: number[] } | null {
  const v = propsOf(p).get(SAMPLE_PROP) as { ref?: unknown; n?: unknown; issueIds?: unknown } | undefined;
  if (!v || typeof v.ref !== 'string') return null;
  return {
    ref: v.ref,
    n: typeof v.n === 'number' && Number.isInteger(v.n) ? v.n : null,
    issueIds: Array.isArray(v.issueIds) ? v.issueIds.filter((x): x is number => typeof x === 'number') : [],
  };
}

export const isLoaderLabel = (l: string): boolean => l === SAMPLE_LABEL || l.startsWith(SAMPLE_REF_LABEL);

/** True if the ticket has a security level: the app does not read it */
export function isSecured(raw: RawIssue): boolean {
  const s = raw.fields?.security;
  return s !== undefined && s !== null;
}

// ---- the sample data, just as sampleToSnapshot builds it (ticket ids = ref)
let declared: Map<string, IssueSnap> | null = null;
/** The sample ticket declared for that ref (epic or ticket), or null if the ref is not from the sample data */
export function declaredSample(ref: string): IssueSnap | null {
  if (!declared) {
    declared = new Map();
    for (const e of PARCELWISE.epics) {
      const s = sampleToSnapshot(e.ref);
      declared.set(e.ref, s.epic);
      for (const i of s.issues) declared.set(i.id, i);
    }
  }
  return declared.get(ref) ?? null;
}

// ---- comments, hours and tickets
function withoutSampleHeader(body: unknown): unknown {
  const doc = body as Node | null;
  const first = doc?.content?.[0];
  if (!doc || first?.type !== 'paragraph' || !inline(first.content).startsWith(SAMPLE_HEADER)) return body;
  return { ...doc, content: doc.content!.slice(1) };
}

/** True if a comment or worklog is restricted to a group or role */
export const isRestricted = (x: { visibility?: unknown }): boolean => x.visibility !== undefined && x.visibility !== null;

/** A comment that not everyone who sees the project can see: restricted to a group or role, or a Service Management internal note */
export const isHiddenComment = (c: RawComment): boolean => isRestricted(c) || c.jsdPublic === false;

/** This app's question: written by an app account and carrying the ul.q mark that postQuestionComment sets */
export const isOurQuestion = (c: RawComment): boolean => c.author?.accountType === 'app' && propsOf(c.properties).has(QUESTION_PROP);

/** null if the comment is restricted or is an internal note */
export function mapComment(raw: RawComment, sample: { ref: string; issue: IssueSnap } | null): CommentSnap | null {
  if (isHiddenComment(raw)) return null;
  const id = String(raw.id);
  const mark = sampleMarkOf(raw.properties);
  if (sample && mark && mark.ref === sample.ref && mark.n !== null) {
    const d = sample.issue.comments[mark.n - 1];
    if (d) return { id, author: { ...d.author }, created: d.created, updated: null, updateAuthor: null, body: adfToText(withoutSampleHeader(raw.body)), byApp: false };
  }
  const created = toIso(raw.created);
  const updated = raw.updated ? toIso(raw.updated) : null;
  const edited = updated !== null && updated !== created;
  return {
    id, author: personOf(raw.author), created,
    updated: edited ? updated : null, updateAuthor: edited ? personOf(raw.updateAuthor ?? raw.author) : null,
    body: adfToText(raw.body),
    byApp: isOurQuestion(raw),
  };
}

export function mapWorklog(raw: RawWorklog): WorklogSnap {
  return {
    id: String(raw.id), author: personOf(raw.author), started: toIso(raw.started),
    seconds: Number(raw.timeSpentSeconds) || 0, updated: toIso(raw.updated ?? raw.started),
  };
}

/** The last edit of the description according to the Jira changelog */
export interface DescriptionEdit { author: Person | null; date: string }

/**
 * Who wrote the current description. edit: what the field's changelog said (null: Jira read it and there are no edits;
 * absent: it could not be read). No edits: the creator (or the reporter if missing) and the creation date. With edits:
 * the author and date of the last one. No changelog: no data, never the creation date of a text that may have changed later
 */
function descriptionSourceOf(f: NonNullable<RawIssue['fields']>, edit: DescriptionEdit | null | undefined): DescriptionSource {
  if (edit === undefined) return { author: null, date: null };
  if (edit !== null) return { author: edit.author, date: edit.date };
  const by = f.creator?.accountId ? f.creator : f.reporter?.accountId ? f.reporter : null;
  return { author: by ? personOf(by) : null, date: f.created ? toIso(f.created) : null };
}

const sameText = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/**
 * A sample ticket that keeps the description the app loaded: its author and date are the declared ones (simulated,
 * like those of its comments) and the changelog is not needed. If someone changed it in Jira, the changelog applies as on
 * any ticket
 */
export function keepsDeclaredDescription(rawIssue: unknown): boolean {
  const raw = rawIssue as RawIssue;
  const mark = sampleMarkOf(raw.properties);
  const decl = mark ? declaredSample(mark.ref) : null;
  return decl !== null && sameText(adfToText(raw.fields?.description), decl.description);
}

/**
 * A REST v3 ticket (with fields and properties) → IssueSnap. comments and worklogs: what was read from their endpoints, all
 * pages. descriptionEdit: what the description's changelog said (see descriptionSourceOf)
 */
export function mapIssue(rawIssue: unknown, o: { comments?: unknown[]; worklogs?: unknown[]; descriptionEdit?: DescriptionEdit | null } = {}): IssueSnap {
  const raw = rawIssue as RawIssue;
  const f = raw.fields ?? {};
  const mark = sampleMarkOf(raw.properties);
  const decl = mark ? declaredSample(mark.ref) : null;
  const sample = mark && decl ? { ref: mark.ref, issue: decl } : null;
  const comments = ((o.comments ?? f.comment?.comments ?? []) as RawComment[])
    .map((c) => mapComment(c, sample))
    .filter((c): c is CommentSnap => c !== null);
  const base: IssueSnap = {
    id: String(raw.id), key: raw.key, type: f.issuetype?.name ?? '', summary: f.summary ?? '',
    description: adfToText(f.description),
    labels: (f.labels ?? []).filter((l) => !isLoaderLabel(l)),
    components: (f.components ?? []).map((c) => c.name ?? '').filter(Boolean),
    status: f.status?.name ?? '', done: f.status?.statusCategory?.key === 'done',
    created: f.created ? toIso(f.created) : '', resolved: f.resolutiondate ? toIso(f.resolutiondate) : null,
    fixVersions: (f.fixVersions ?? []).map((v) => v.name ?? '').filter(Boolean),
    assignee: f.assignee ? personOf(f.assignee) : null,
    comments, worklogs: ((o.worklogs ?? []) as RawWorklog[]).filter((w) => !isRestricted(w)).map(mapWorklog),
    descriptionSource: descriptionSourceOf(f, o.descriptionEdit),
  };
  if (!decl) return base;
  const { author, date } = decl.descriptionSource;
  return {
    ...base, type: decl.type, status: decl.status, done: decl.done, created: decl.created, resolved: decl.resolved,
    fixVersions: [...decl.fixVersions], worklogs: decl.worklogs.map((w) => ({ ...w, author: { ...w.author } })),
    descriptionSource: sameText(base.description, decl.description) ? { author: author ? { ...author } : null, date } : base.descriptionSource,
  };
}
