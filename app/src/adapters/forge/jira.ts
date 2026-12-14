// JiraPort over the Jira REST v3, with requestJira from @forge/api.
// Who calls: the user (asUser) for what a screen asks on their behalf (viewer, listProjects, getIssueBrief 'user',
// postAnswerComment); the app (asApp) for what runs in the queue or writes as the app.
// Rules:
// - A 429 waits what Retry-After says and retries up to 3 times. Any other error throws JiraHttpError.
// - Reads are complete or nothing: if a page fails, it throws. Tickets with a security level are not read.
// - Writes to the same ticket: at most 20 every 2 s and 100 every 30 s (Jira's per-ticket limit).
// - Sample data is marked with the ul.sample property (tickets, comments, hours) and the ul-sample and ul-ref-<ref> labels,
//   to resume an interrupted load without duplicating anything. See createSample. A ticket with that mark never enters a real epic.
import api, { route, type Route } from '@forge/api';
import type { JiraPort, SampleProgress } from '../../ports';
import type { EpicSnapshot, IssueBrief, IssueSnap, Person, QuestionDraft, Viewer } from '../../core/types';
import { isRealAccount, questionCommentAdf } from '../../core/questions/adf';
import { PARCELWISE } from '../../core/sample/parcelwise';
import {
  OP_PROP, QUESTION_PROP, SAMPLE_HEADER, SAMPLE_LABEL, SAMPLE_PROP, SAMPLE_REF_LABEL,
  declaredSample, isHiddenComment, isSecured, keepsDeclaredDescription, mapIssue, personOf, propsOf, sampleMarkOf, textToAdf, toIso, toJiraDate,
  type DescriptionEdit, type RawComment, type RawIssue, type RawIssueType, type RawUser, type RawWorklog,
} from './adf';

type Actor = 'user' | 'app';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A REST error. With status 429 it can be retried later: retryAfterMs says how long Jira asked to wait */
export class JiraHttpError extends Error {
  constructor(readonly status: number, readonly method: string, readonly path: string, detail: string, readonly retryAfterMs?: number) {
    super(`Jira ${method} ${path} failed with ${status}${detail ? `: ${detail}` : ''}`);
    this.name = 'JiraHttpError';
  }
}

export interface ForgeJiraOptions {
  /** For tests: wait without waiting */
  sleep?: (ms: number) => Promise<void>;
  nowMs?: () => number;
}

const ISSUE_FIELDS = ['summary', 'description', 'issuetype', 'project', 'status', 'labels', 'components', 'created', 'resolutiondate', 'fixVersions', 'assignee', 'security', 'parent', 'subtasks', 'creator', 'reporter'];
const BRIEF_FIELDS = ['issuetype', 'project', 'status', 'assignee', 'security', 'parent'];
const MAX_RETRIES = 3;
/**
 * Waits for 429: the queue consumer has 900 s. Never more than 30 s per response, and no more than 90 s in total per
 * port call (adding up all its REST requests). Beyond that: JiraHttpError 429, without waiting
 */
const MAX_WAIT_MS = 30_000;
const MAX_TOTAL_WAIT_MS = 90_000;
const PAGE = 100;
const WORKLOG_PAGE = 1000;
/** visibleComments limit: 5 pages of 100, the newest ones */
const VISIBLE_COMMENTS_MAX = 500;
const READ_CONCURRENCY = 4;
/** reconcileIssues accepts up to 50 ids; the `parent in (…)` clauses go in groups of 50 */
const BATCH = 50;
/** The bulk changelog (POST /changelog/bulkfetch) accepts up to 1000 tickets per request; 1000 changes per page is its default */
const CHANGELOG_BATCH = 1000;
const CHANGELOG_PAGE = 1000;

/** Level in the Jira hierarchy: 1 epic, 0 ticket, -1 subtask */
export function levelOf(t: RawIssueType | undefined): number {
  if (typeof t?.hierarchyLevel === 'number') return t.hierarchyLevel;
  if (t?.subtask) return -1;
  return t?.name === 'Epic' ? 1 : 0;
}

/** Retry-After in seconds or as an HTTP date; with no header, 2 s */
function retryAfterMs(h: string | null, now: number): number {
  if (h === null || h.trim() === '') return 2000;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(h);
  return Number.isNaN(at) ? 2000 : Math.max(0, at - now);
}

const chunk = <T>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, k) => xs.slice(k * n, k * n + n));

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const k = next++;
      out[k] = await fn(items[k]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** A read that Jira returned as fine but is not complete (a page is missing, a page does not move forward, properties are missing) */
export class JiraIncompleteError extends Error {
  constructor(what: string) {
    super(`Incomplete Jira read: ${what}`);
    this.name = 'JiraIncompleteError';
  }
}

/**
 * Per-ticket write limit: waits just enough to stay under 20 every 2 s and 100 every 30 s.
 * A ticket is counted once whether it comes by its key or by its id: alias(key, id) joins the two.
 */
export class WriteLimiter {
  private readonly writes = new Map<string, number[]>();
  private readonly ids = new Map<string, string>();
  constructor(
    private readonly nowMs: () => number,
    private readonly sleep: (ms: number) => Promise<void>,
    private readonly windows: { ms: number; max: number }[] = [{ ms: 2000, max: 20 }, { ms: 30_000, max: 100 }],
  ) {}

  /** The key and the id are the same ticket: what was already counted under the key moves to the id */
  alias(key: string, id: string): void {
    if (!key || !id || key === id || this.ids.get(key) === id) return;
    this.ids.set(key, id);
    const counted = this.writes.get(key);
    if (counted) {
      this.writes.set(id, [...(this.writes.get(id) ?? []), ...counted].sort((a, b) => a - b));
      this.writes.delete(key);
    }
  }

  async wait(keyOrId: string): Promise<void> {
    const longest = Math.max(...this.windows.map((w) => w.ms));
    for (;;) {
      const issue = this.ids.get(keyOrId) ?? keyOrId;
      const now = this.nowMs();
      const recent = (this.writes.get(issue) ?? []).filter((t) => now - t < longest);
      let waitMs = 0;
      for (const w of this.windows) {
        const inWindow = recent.filter((t) => now - t < w.ms);
        if (inWindow.length >= w.max) waitMs = Math.max(waitMs, inWindow[inWindow.length - w.max]! + w.ms - now);
      }
      if (waitMs <= 0) {
        recent.push(now);
        this.writes.set(issue, recent);
        return;
      }
      await this.sleep(waitMs);
    }
  }
}

interface Env {
  sleep: (ms: number) => Promise<void>;
  nowMs: () => number;
  limiter: WriteLimiter;
}

/**
 * The write limit belongs to the instance. Each port call opens its own session, with its own wait limit
 * for 429: two calls in a row do not share the 90 s
 */
export function makeForgeJira(o: ForgeJiraOptions = {}): JiraPort {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const nowMs = o.nowMs ?? Date.now;
  const env: Env = { sleep, nowMs, limiter: new WriteLimiter(nowMs, sleep) };
  const s = (): JiraPort => openSession(env);
  return {
    viewer: () => s().viewer(),
    getIssueBrief: (issueKey, as) => s().getIssueBrief(issueKey, as),
    getEpicSnapshot: (epicKey) => s().getEpicSnapshot(epicKey),
    postQuestionComment: (issueKey, mention, qs) => s().postQuestionComment(issueKey, mention, qs),
    postAnswerComment: (issueKey, text, opId) => s().postAnswerComment(issueKey, text, opId),
    findCommentByOp: (issueKey, opId) => s().findCommentByOp(issueKey, opId),
    listProjects: () => s().listProjects(),
    visibleIssues: (issueKeys) => s().visibleIssues(issueKeys),
    visibleComments: (issueKey) => s().visibleComments(issueKey),
    createSample: (projectKey, assignee, done, save) => s().createSample(projectKey, assignee, done, save),
  };
}

function openSession({ sleep, nowMs, limiter }: Env): JiraPort {
  /** What this port call has already waited for 429 responses, adding up all its requests */
  let waited = 0;

  /** What is read from Jira joins the key and the id of each ticket, so their writes are counted together */
  const learn = (raw: { id?: string | number; key?: string } | null | undefined): void => {
    if (raw?.key && raw.id !== undefined) limiter.alias(raw.key, String(raw.id));
  };
  /** The ticket id comes from the `self` link of a just-created comment or worklog */
  const learnFromSelf = (keyOrId: string, self: unknown): void => {
    const id = typeof self === 'string' ? /\/issue\/(\d+)\//.exec(self)?.[1] : undefined;
    if (id) limiter.alias(keyOrId, id);
  };

  /**
   * One REST call. missing: 404 and 403 return null instead of throwing. writeTo: the ticket being written; every attempt,
   * including the retry after a 429, first goes through that ticket's write limit
   */
  async function req(actor: Actor, method: string, path: Route, body?: unknown, opts: { missing?: boolean; badRequestBody?: boolean; writeTo?: string } = {}): Promise<Json> {
    const init = {
      method,
      headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };
    for (let attempt = 0; ; attempt++) {
      if (opts.writeTo !== undefined) await limiter.wait(opts.writeTo);
      const fetcher = actor === 'user' ? api.asUser() : api.asApp();
      const res = await fetcher.requestJira(path, init);
      if (res.status === 429) {
        const wait = retryAfterMs(res.headers.get('Retry-After'), nowMs());
        if (attempt < MAX_RETRIES && wait <= MAX_WAIT_MS && waited + wait <= MAX_TOTAL_WAIT_MS) {
          waited += wait;            // before sleeping: parallel requests of the same call see what is already committed
          await sleep(wait);
          continue;
        }
        const why = attempt >= MAX_RETRIES ? `still limited after ${MAX_RETRIES} retries`
          : wait > MAX_WAIT_MS ? `Retry-After ${Math.ceil(wait / 1000)} s is over the ${MAX_WAIT_MS / 1000} s wait cap`
            : `waiting ${Math.ceil(wait / 1000)} s more would pass the ${MAX_TOTAL_WAIT_MS / 1000} s total for this call`;
        throw new JiraHttpError(429, method, path.value.split('?')[0]!, why, wait);
      }
      if (opts.missing && (res.status === 404 || res.status === 403)) return null;
      // The bulk endpoint answers 400 when it could not create any, with the details of each one in the body
      if (opts.badRequestBody && res.status === 400) {
        const text = await res.text().catch(() => '');
        try { return JSON.parse(text); } catch { throw new JiraHttpError(400, method, path.value.split('?')[0]!, text.slice(0, 300)); }
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        throw new JiraHttpError(res.status, method, path.value.split('?')[0]!, detail);
      }
      if (res.status === 204) return null;
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }
  }

  /** /search/jql with all its pages (nextPageToken). reconcile: ids that must show up even if just created */
  async function search(actor: Actor, jql: string, o: { fields?: string[]; reconcile?: number[] } = {}): Promise<RawIssue[]> {
    const out: RawIssue[] = [];
    let token: string | undefined;
    do {
      const page = await req(actor, 'POST', route`/rest/api/3/search/jql`, {
        jql, fields: o.fields ?? ISSUE_FIELDS, properties: [SAMPLE_PROP], maxResults: PAGE,
        ...(token ? { nextPageToken: token } : {}),
        ...(o.reconcile && o.reconcile.length > 0 ? { reconcileIssues: o.reconcile.slice(0, BATCH) } : {}),
      });
      const issues = (page?.issues ?? []) as RawIssue[];
      issues.forEach(learn);
      out.push(...issues);
      if (page?.isLast === true) break;
      const next = typeof page?.nextPageToken === 'string' && page.nextPageToken !== '' ? page.nextPageToken as string : undefined;
      // isLast false with no other page to request, or the same page again: the read cannot be completed
      if (page?.isLast === false && (next === undefined || next === token)) throw new JiraIncompleteError(`search "${jql}" says more pages follow but gives no new token`);
      token = next;
    } while (token);
    return out;
  }

  /**
   * Every page of an endpoint with startAt/total. Throws if a page has no total, does not start where requested, or comes
   * empty when the total says more are missing. An item repeated across pages is kept once; if without repeats it does not reach the total, it throws
   */
  async function pages<T extends { id: string | number }>(what: string, get: (startAt: number) => Promise<Json>, itemsOf: (page: Json) => T[]): Promise<T[]> {
    const seen = new Map<string, T>();
    let total = 0;
    for (let startAt = 0; ;) {
      const page = await get(startAt);
      total = Number(page?.total);
      if (!Number.isFinite(total)) throw new JiraIncompleteError(`${what}: page without total`);
      if (typeof page?.startAt === 'number' && page.startAt !== startAt) throw new JiraIncompleteError(`${what}: asked from ${startAt}, got from ${page.startAt}`);
      const items = itemsOf(page);
      for (const it of items) seen.set(String(it.id), it);
      startAt += items.length;
      if (startAt >= total) break;
      if (items.length === 0) throw new JiraIncompleteError(`${what}: empty page at ${startAt} of ${total}`);
    }
    if (seen.size < total) throw new JiraIncompleteError(`${what}: ${seen.size} of ${total}`);
    return [...seen.values()];
  }

  /**
   * Every comment of a ticket, with its properties. If the page did not bring them, they are requested from the comment list
   * (which does expand them). A comment the list returns without the field has no properties; one the list does not
   * return, or a list that fails, throws: they are never assumed empty unless Jira says so
   */
  async function comments(actor: Actor, issue: string): Promise<RawComment[]> {
    const out = await pages<RawComment>(`comments of ${issue}`,
      (startAt) => req(actor, 'GET', route`/rest/api/3/issue/${issue}/comment?startAt=${startAt}&maxResults=${PAGE}&orderBy=created&expand=properties`),
      (page) => (page?.comments ?? []) as RawComment[]);
    const missing = out.filter((c) => c.properties === undefined);
    for (const ids of chunk(missing.map((c) => Number(c.id)), BATCH)) {
      const page = await req(actor, 'POST', route`/rest/api/3/comment/list?expand=properties`, { ids });
      const props = new Map(((page?.values ?? []) as RawComment[]).map((c) => [String(c.id), c.properties ?? []]));
      for (const c of missing) {
        if (!ids.includes(Number(c.id))) continue;
        const p = props.get(String(c.id));
        if (p === undefined) throw new JiraIncompleteError(`properties of comment ${c.id}`);
        c.properties = p;
      }
    }
    return out;
  }

  /** Every worklog of a ticket */
  async function worklogs(actor: Actor, issue: string, withProps = false): Promise<RawWorklog[]> {
    return pages<RawWorklog>(`worklogs of ${issue}`,
      (startAt) => (withProps
        ? req(actor, 'GET', route`/rest/api/3/issue/${issue}/worklog?startAt=${startAt}&maxResults=${WORKLOG_PAGE}&expand=properties`)
        : req(actor, 'GET', route`/rest/api/3/issue/${issue}/worklog?startAt=${startAt}&maxResults=${WORKLOG_PAGE}`)),
      (page) => (page?.worklogs ?? []) as RawWorklog[]);
  }

  /** Jira says time tracking is off (not an error: there are no hours to read) */
  const isTrackingOff = (e: unknown): boolean =>
    e instanceof JiraHttpError && e.status >= 400 && e.status < 500 && e.status !== 429 && /time\s*tracking/i.test(e.message);

  const isSampleIssue = (raw: RawIssue): boolean => {
    const m = sampleMarkOf(raw.properties);
    return m !== null && declaredSample(m.ref) !== null;
  };

  /**
   * The last edit of each ticket's description, from the bulk changelog filtered by the description field
   * (2026-12-09). One call per 1000 tickets, plus the pages nextPageToken follows. A ticket with no edits
   * stays null. If the changelog cannot be read (Jira rejects it, the list is missing, a page repeats the token), returns
   * null and no description has an author: "no edits" is never assumed unless Jira says so
   */
  async function descriptionEdits(ids: string[]): Promise<Map<string, DescriptionEdit | null> | null> {
    type RawHistory = { author?: RawUser | null; created?: string; items?: { field?: string; fieldId?: string }[] };
    const last = new Map<string, DescriptionEdit>();
    try {
      for (const batch of chunk(ids, CHANGELOG_BATCH)) {
        let token: string | undefined;
        do {
          const page = await req('app', 'POST', route`/rest/api/3/changelog/bulkfetch`, {
            issueIdsOrKeys: batch, fieldIds: ['description'], maxResults: CHANGELOG_PAGE, ...(token ? { nextPageToken: token } : {}),
          });
          const logs: unknown = page?.issueChangeLogs;
          if (!Array.isArray(logs)) return null;
          for (const log of logs as { issueId?: unknown; changeHistories?: unknown }[]) {
            if (!Array.isArray(log?.changeHistories)) return null;
            const id = String(log.issueId);
            if (!batch.includes(id)) continue;
            for (const h of log.changeHistories as RawHistory[]) {
              if (!(h?.items ?? []).some((it) => it?.fieldId === 'description' || it?.field === 'description')) continue;
              const date = toIso(String(h.created));
              const prev = last.get(id);
              if (!prev || Date.parse(date) >= Date.parse(prev.date)) last.set(id, { author: h.author?.accountId ? personOf(h.author) : null, date });
            }
          }
          const next = typeof page?.nextPageToken === 'string' && page.nextPageToken !== '' ? page.nextPageToken as string : undefined;
          if (next !== undefined && next === token) return null;
          token = next;
        } while (token);
      }
    } catch {
      return null;
    }
    return new Map(ids.map((id) => [id, last.get(id) ?? null]));
  }

  async function releasesOf(projectKey: string): Promise<EpicSnapshot['releases']> {
    const versions = ((await req('app', 'GET', route`/rest/api/3/project/${projectKey}/versions`)) ?? []) as
      { name?: string; description?: string; released?: boolean; releaseDate?: string }[];
    return versions
      .filter((v) => v.released === true && typeof v.releaseDate === 'string' && v.name)
      .map((v) => ({ version: v.name!, released: v.releaseDate!, notes: v.description ?? '' }));
  }

  async function getEpicSnapshot(epicKey: string): Promise<EpicSnapshot> {
    const epic = (await req('app', 'GET', route`/rest/api/3/issue/${epicKey}?fields=${ISSUE_FIELDS.join(',')}&properties=${SAMPLE_PROP}`)) as RawIssue;
    if (isSecured(epic)) throw new Error(`Epic ${epicKey} has a security level: the app does not read it`);
    learn(epic);
    const mark = sampleMarkOf(epic.properties);
    const isSample = mark !== null && PARCELWISE.epics.some((e) => e.ref === mark.ref);
    // Only tickets from the epic's project: someone who sees the project may not see another one (and a child from another project is not quoted)
    const home = epic.fields?.project;
    const readable = (i: RawIssue): boolean => {
      if (isSecured(i)) return false;
      // A ticket loaded by the sample data (property ul.sample) never enters a real epic: its comments and hours are the
      // declared ones, nobody's real work, and must not end up in a claim or its wages
      if (!isSample && sampleMarkOf(i.properties) !== null) return false;
      const p = i.fields?.project;
      return home?.id !== undefined && p?.id !== undefined ? p.id === home.id : p?.key !== undefined && p.key === home?.key;
    };

    const children = (await search('app', `parent = ${epic.id} ORDER BY key ASC`, { reconcile: isSample ? mark!.issueIds : [] })).filter(readable);
    const parents = children.filter((c) => (c.fields?.subtasks?.length ?? 0) > 0).map((c) => String(c.id));
    const subtasks: RawIssue[] = [];
    for (const ids of chunk(parents, BATCH)) {
      subtasks.push(...(await search('app', `parent in (${ids.join(', ')}) ORDER BY key ASC`)).filter(readable));
    }
    const all = [epic, ...children, ...subtasks];

    // Sample hours are the declared ones; the others need time tracking turned on.
    // /configuration is not asked (it would need an admin scope): the worklog endpoint says so when it answers
    // that it is off. From then on no more hours are requested and none are used
    let hoursRead = true;
    const hoursOf = async (raw: RawIssue): Promise<RawWorklog[]> => {
      if (!hoursRead || isSampleIssue(raw)) return [];
      try {
        return await worklogs('app', String(raw.id));
      } catch (e) {
        if (!isTrackingOff(e)) throw e;
        hoursRead = false;
        return [];
      }
    };

    // Who wrote each description: a single changelog read for the whole epic. Sample tickets that
    // keep the loaded description carry their declared author and are left out (on an untouched sample epic, no call)
    const asked = all.filter((raw) => !keepsDeclaredDescription(raw)).map((raw) => String(raw.id));
    const edits = asked.length > 0 ? await descriptionEdits(asked) : null;
    const read: IssueSnap[] = await mapLimit(all, READ_CONCURRENCY, async (raw) => {
      const [cs, ws] = await Promise.all([comments('app', String(raw.id)), hoursOf(raw)]);
      const id = String(raw.id);
      return mapIssue(raw, { comments: cs, worklogs: ws, ...(edits?.has(id) ? { descriptionEdit: edits.get(id) as DescriptionEdit | null } : {}) });
    });
    const snaps = hoursRead ? read : read.map((s) => ({ ...s, worklogs: [] }));

    const projectKey = epic.fields?.project?.key ?? epicKey.split('-')[0]!;
    return {
      projectKey, isSample, company: isSample ? PARCELWISE.company : null, hoursRead,
      releases: isSample ? PARCELWISE.releases.map((r) => ({ ...r })) : await releasesOf(projectKey),
      epic: snaps[0]!, issues: snaps.slice(1),
    };
  }

  async function getIssueBrief(issueKey: string, as: Actor): Promise<IssueBrief | null> {
    const raw = (await req(as, 'GET', route`/rest/api/3/issue/${issueKey}?fields=${BRIEF_FIELDS.join(',')}&properties=${SAMPLE_PROP}`, undefined, { missing: true })) as RawIssue | null;
    if (!raw || isSecured(raw)) return null;
    learn(raw);
    const f = raw.fields ?? {};
    const level = levelOf(f.issuetype);
    let epicKey: string | null = null;
    if (level === 1) epicKey = raw.key;
    else if (level === 0) epicKey = f.parent?.fields?.issuetype && levelOf(f.parent.fields.issuetype) !== 1 ? null : f.parent?.key ?? null;
    else if (level === -1 && f.parent?.key) {
      const parent = (await req(as, 'GET', route`/rest/api/3/issue/${f.parent.key}?fields=${'issuetype,parent'}`, undefined, { missing: true })) as RawIssue | null;
      epicKey = parent && levelOf(parent.fields?.issuetype) === 0 ? parent.fields?.parent?.key ?? null : null;
    }
    const perms = await req(as, 'GET', route`/rest/api/3/mypermissions?issueKey=${raw.key}&permissions=ADD_COMMENTS`);
    const mark = sampleMarkOf(raw.properties);
    const decl = mark ? declaredSample(mark.ref) : null;
    return {
      id: String(raw.id), key: raw.key, epicKey, projectKey: f.project?.key ?? raw.key.split('-')[0]!,
      done: decl ? decl.done : f.status?.statusCategory?.key === 'done',
      isSample: decl !== null, assignee: f.assignee ? personOf(f.assignee) : null,
      canComment: perms?.permissions?.ADD_COMMENTS?.havePermission === true,
    };
  }

  /** The projects the user can browse (action=browse: Browse projects; not the ones they only administer) */
  async function listProjects(): Promise<{ key: string; name: string; hasEpicType: boolean }[]> {
    const out: { key: string; name: string; hasEpicType: boolean }[] = [];
    for (let startAt = 0; ;) {
      const page = await req('user', 'GET', route`/rest/api/3/project/search?action=browse&expand=issueTypes&startAt=${startAt}&maxResults=50`);
      const values = (page?.values ?? []) as { key: string; name: string; issueTypes?: RawIssueType[] }[];
      out.push(...values.map((p) => ({ key: p.key, name: p.name, hasEpicType: (p.issueTypes ?? []).some((t) => levelOf(t) === 1) })));
      startAt += values.length;
      if (page?.isLast !== false || values.length === 0) break;
    }
    return out;
  }

  async function viewer(): Promise<Viewer> {
    const [me, perms, projects] = await Promise.all([
      req('user', 'GET', route`/rest/api/3/myself`),
      req('user', 'GET', route`/rest/api/3/mypermissions?permissions=ADMINISTER`),
      listProjects(),
    ]);
    return { person: personOf(me), isAdmin: perms?.permissions?.ADMINISTER?.havePermission === true, projects: projects.map((p) => p.key) };
  }

  /**
   * visibleIssues (2026-12-09): of these keys, the ones the user can see today and that have no security level.
   * POST /rest/api/3/issue/bulkfetch as the user, 100 keys at a time, asking only for security and project. A key that does not
   * come back in issues (Jira puts it in issueErrors: it does not exist or cannot be seen) does not count; one with a security level neither.
   * It only returns requested keys, exactly as requested: the old key of a moved ticket is left out. On any
   * error it returns the empty set and never throws. TODO: confirm the { issues, issueErrors } shape on a real site
   */
  async function visibleIssues(issueKeys: string[]): Promise<Set<string>> {
    const BULK_FETCH_MAX = 100;
    const wanted = [...new Set(issueKeys.filter((k) => typeof k === 'string' && k !== ''))];
    const out = new Set<string>();
    try {
      for (const keys of chunk(wanted, BULK_FETCH_MAX)) {
        const page = await req('user', 'POST', route`/rest/api/3/issue/bulkfetch`, { issueIdsOrKeys: keys, fields: ['security', 'project'] });
        const issues: unknown = page?.issues;
        if (!Array.isArray(issues)) return new Set();
        for (const raw of issues as RawIssue[]) {
          if (typeof raw?.key !== 'string' || !keys.includes(raw.key) || isSecured(raw)) continue;
          learn(raw);
          out.add(raw.key);
        }
      }
    } catch {
      return new Set();
    }
    return out;
  }

  /**
   * Ids of a ticket's comments the user can see today: as the user, Jira leaves out those restricted to a group or
   * role they do not belong to (REST v3 docs "Get comments", read on 2026-12-09). Newest first, up to
   * VISIBLE_COMMENTS_MAX: older ones count as not visible. Never throws: on an error or an odd page, empty
   */
  async function visibleComments(issueKey: string): Promise<Set<string>> {
    const out = new Set<string>();
    if (typeof issueKey !== 'string' || issueKey === '') return out;
    try {
      for (let startAt = 0; startAt < VISIBLE_COMMENTS_MAX;) {
        const page = await req('user', 'GET', route`/rest/api/3/issue/${issueKey}/comment?startAt=${startAt}&maxResults=${PAGE}&orderBy=-created`);
        const items: unknown = page?.comments;
        const total = Number(page?.total);
        if (!Array.isArray(items) || !Number.isFinite(total)) return new Set();
        for (const c of items as RawComment[]) if (c?.id !== undefined && c.id !== null) out.add(String(c.id));
        startAt += items.length;
        if (startAt >= total) break;
        if (items.length === 0) return new Set();
      }
    } catch {
      return new Set();
    }
    return out;
  }

  async function postQuestionComment(issueKey: string, mention: Person | null, qs: QuestionDraft[]): Promise<{ id: string; created: string }> {
    const res = await req('app', 'POST', route`/rest/api/3/issue/${issueKey}/comment`, {
      body: questionCommentAdf(mention, qs), properties: [{ key: QUESTION_PROP, value: { v: 1 } }],
    }, { writeTo: issueKey });
    learnFromSelf(issueKey, res.self);
    return { id: String(res.id), created: toIso(res.created) };
  }

  async function postAnswerComment(issueKey: string, text: string, opId: string): Promise<{ id: string; created: string; author: Person }> {
    const res = await req('user', 'POST', route`/rest/api/3/issue/${issueKey}/comment`, {
      body: textToAdf(text), properties: [{ key: OP_PROP, value: { opId } }],
    }, { writeTo: issueKey });
    learnFromSelf(issueKey, res.self);
    return { id: String(res.id), created: toIso(res.created), author: personOf(res.author) };
  }

  /** The visible comment that carries that opId, or null. If the comments cannot be read, it throws: it never answers null without knowing */
  async function findCommentByOp(issueKey: string, opId: string): Promise<{ id: string; created: string; author: Person } | null> {
    const c = (await comments('app', issueKey)).find((x) => !isHiddenComment(x)
      && (propsOf(x.properties).get(OP_PROP) as { opId?: unknown } | undefined)?.opId === opId);
    return c ? { id: String(c.id), created: toIso(c.created), author: personOf(c.author) } : null;
  }

  /**
   * Creates the 3 sample epics and their tickets (50 per call), then the comments and, if Jira allows, the hours.
   * Saves progress after each creation. On resume: what the progress already has is used by its id; a ticket whose
   * ul-ref-<ref> label is already in the project is adopted instead of created; a comment or worklog that is already
   * on the ticket with its ul.sample { ref, n } mark too. Progress: issues by ref; comments by `<ref>#<n>` and the hours
   * by `<ref>#w<n>`. Throws if it could not create a ticket or a comment; the hours are the only thing that can be skipped.
   */
  async function createSample(projectKey: string, assignee: Person, done: SampleProgress, save: (p: SampleProgress) => Promise<void>): Promise<SampleProgress> {
    if (done.finished) return done;
    const p: SampleProgress = structuredClone(done);
    const saveNow = (): Promise<void> => save(structuredClone(p));

    const project = await req('app', 'GET', route`/rest/api/3/project/${projectKey}?expand=issueTypes`);
    const types = (project?.issueTypes ?? []) as RawIssueType[];
    const epicType = types.find((t) => levelOf(t) === 1 && t.id);
    if (!epicType) throw new Error(`Project ${projectKey} has no Epic work type`);
    const standard = types.filter((t) => levelOf(t) === 0 && t.id);
    const typeId = (name: string): string => (standard.find((t) => t.name === name) ?? standard.find((t) => t.name === 'Task') ?? standard[0])?.id ?? '';
    if (!typeId('Task')) throw new Error(`Project ${projectKey} has no standard work type`);
    const projectId = String(project.id);
    const refs = PARCELWISE.epics.flatMap((e) => [e.ref, ...e.issues.map((i) => i.ref)]);

    const refOf = (raw: RawIssue): string | undefined =>
      raw.fields?.labels?.find((l) => l.startsWith(SAMPLE_REF_LABEL))?.slice(SAMPLE_REF_LABEL.length) ?? sampleMarkOf(raw.properties)?.ref;

    // 1. The epics in the progress that will be parent of a new ticket are read by id: if they no longer exist, moved to another
    //    project or are not of that ref, they are removed from the progress and searched or created again. If their key changed, the new one is used
    let changed = false;
    for (const e of PARCELWISE.epics) {
      const saved = p.issues[e.ref];
      if (!saved || e.issues.every((i) => p.issues[i.ref])) continue;
      const raw = (await req('app', 'GET', route`/rest/api/3/issue/${saved.id}?fields=${'project,labels'}&properties=${SAMPLE_PROP}`, undefined, { missing: true })) as RawIssue | null;
      if (raw && String(raw.fields?.project?.id) === projectId && refOf(raw) === e.ref) {
        learn(raw);
        if (raw.key !== saved.key) { p.issues[e.ref] = { key: raw.key, id: String(raw.id) }; changed = true; }
      } else {
        delete p.issues[e.ref];
        changed = true;
      }
    }
    if (changed) await saveNow();

    // 2. Tickets already created by a load that was cut off before saving progress: they are searched by their ul-ref-<ref> label
    const missingRefs = refs.filter((r) => !p.issues[r]);
    if (missingRefs.length > 0) {
      const labels = missingRefs.map((r) => `"${SAMPLE_REF_LABEL}${r}"`).join(', ');
      let adopted = false;
      for (const raw of await search('app', `project = ${projectId} AND labels in (${labels}) ORDER BY key ASC`, { fields: ['labels', 'project'] })) {
        const ref = refOf(raw);
        if (ref && missingRefs.includes(ref) && !p.issues[ref]) {
          p.issues[ref] = { key: raw.key, id: String(raw.id) };
          adopted = true;
        }
      }
      if (adopted) await saveNow();
    }

    // 3. Epics, then their tickets. Progress is saved as soon as Jira answers, before any other call
    let assign = isRealAccount(assignee);
    const base = (ref: string, s: { summary: string; description: string; labels: string[] }) => ({
      project: { id: projectId }, summary: s.summary, description: textToAdf(s.description),
      labels: [...s.labels, SAMPLE_LABEL, SAMPLE_REF_LABEL + ref],
    });
    const createBatch = async (items: { ref: string; fields: Record<string, unknown> }[]): Promise<void> => {
      let pending = items;
      for (let attempt = 0; pending.length > 0; attempt++) {
        const body = { issueUpdates: pending.map((i) => ({
          fields: { ...i.fields, ...(assign ? { assignee: { id: assignee.key } } : {}) },
          properties: [{ key: SAMPLE_PROP, value: { ref: i.ref } }],
        })) };
        const res = await req('app', 'POST', route`/rest/api/3/issue/bulk`, body, { badRequestBody: true });
        const errors = (res?.errors ?? []) as { failedElementNumber?: number; elementErrors?: { errorMessages?: string[]; errors?: Record<string, string> } }[];
        const failed = new Set(errors.map((e) => e.failedElementNumber));
        const ok = pending.filter((_, k) => !failed.has(k));
        ((res?.issues ?? []) as { id: string | number; key: string }[]).forEach((iss, k) => {
          const ref = ok[k]?.ref;
          if (ref) p.issues[ref] = { key: iss.key, id: String(iss.id) };
        });
        if (ok.length > 0) await saveNow();
        ((res?.issues ?? []) as { id: string | number; key: string }[]).forEach(learn);
        if (errors.length === 0 && ok.length > 0) return;
        if (errors.length === 0) throw new Error('Could not create sample tickets (Jira created none)');
        // Jira does not allow assigning tickets to the person who loaded the sample data: retry once without an assignee
        const assigneeRefused = errors.some((e) => e.elementErrors?.errors?.assignee !== undefined);
        if (assign && assigneeRefused && attempt === 0) {
          assign = false;
          pending = pending.filter((_, k) => failed.has(k));
          continue;
        }
        const why = errors.map((e) => {
          const ref = pending[e.failedElementNumber ?? -1]?.ref ?? '?';
          const msgs = [...(e.elementErrors?.errorMessages ?? []), ...Object.values(e.elementErrors?.errors ?? {})];
          return `${ref}: ${msgs.join(' ') || 'rejected'}`;
        });
        throw new Error(`Could not create sample tickets (${why.join('; ')})`);
      }
    };

    const missingEpics = PARCELWISE.epics.filter((e) => !p.issues[e.ref]);
    if (missingEpics.length > 0) {
      const epicName = await epicNameField(projectId, epicType.id!);
      await createBatch(missingEpics.map((e) => ({
        ref: e.ref, fields: { ...base(e.ref, e), issuetype: { id: epicType.id }, ...(epicName ? { [epicName]: e.summary } : {}) },
      })));
    }
    const missing = PARCELWISE.epics.flatMap((e) => e.issues.filter((i) => !p.issues[i.ref]).map((i) => ({ e, i })));
    for (const batch of chunk(missing, BATCH)) {
      await createBatch(batch.map(({ e, i }) => ({
        ref: i.ref, fields: { ...base(i.ref, i), issuetype: { id: typeId(i.type) }, parent: { key: p.issues[e.ref]!.key } },
      })));
    }

    // 4. On each epic, the ids of its tickets: getEpicSnapshot requests them even if search does not see them yet
    for (const e of PARCELWISE.epics) {
      const epic = p.issues[e.ref]!;
      await req('app', 'PUT', route`/rest/api/3/issue/${epic.id}/properties/${SAMPLE_PROP}`,
        { ref: e.ref, issueIds: e.issues.map((i) => Number(p.issues[i.ref]!.id)) }, { writeTo: epic.id });
    }

    // 5. Comments, with the header `Sample · <author> · <date>`
    for (const i of PARCELWISE.epics.flatMap((e) => e.issues)) {
      const key = (n: number) => `${i.ref}#${n}`;
      if (i.comments.every((_, k) => p.comments[key(k + 1)])) continue;
      const id = p.issues[i.ref]!.id;
      let adopted = false;
      for (const c of await comments('app', id)) {
        const m = sampleMarkOf(c.properties);
        if (m?.ref === i.ref && m.n !== null && !p.comments[key(m.n)]) { p.comments[key(m.n)] = String(c.id); adopted = true; }
      }
      if (adopted) await saveNow();
      for (const [k, c] of i.comments.entries()) {
        if (p.comments[key(k + 1)]) continue;
        const res = await req('app', 'POST', route`/rest/api/3/issue/${id}/comment`, {
          body: { type: 'doc', version: 1, content: [
            { type: 'paragraph', content: [{ type: 'text', text: `${SAMPLE_HEADER}${c.author.name} · ${c.created.slice(0, 10)}` }] },
            ...textToAdf(c.body).content,
          ] },
          properties: [{ key: SAMPLE_PROP, value: { ref: i.ref, n: k + 1 } }],
        }, { writeTo: id });
        p.comments[key(k + 1)] = String(res.id);
        await saveNow();
      }
    }

    // 6. Hours: if Jira does not accept them (time tracking off, permissions), it goes on without them
    try {
      for (const i of PARCELWISE.epics.flatMap((e) => e.issues)) {
        const key = (n: number) => `${i.ref}#w${n}`;
        if (i.worklogs.every((_, k) => p.comments[key(k + 1)])) continue;
        const id = p.issues[i.ref]!.id;
        let adopted = false;
        for (const w of await worklogs('app', id, true)) {
          const m = sampleMarkOf(w.properties);
          if (m?.ref === i.ref && m.n !== null && !p.comments[key(m.n)]) { p.comments[key(m.n)] = String(w.id); adopted = true; }
        }
        if (adopted) await saveNow();
        for (const [k, w] of i.worklogs.entries()) {
          if (p.comments[key(k + 1)]) continue;
          const res = await req('app', 'POST', route`/rest/api/3/issue/${id}/worklog?notifyUsers=false&adjustEstimate=leave`, {
            started: toJiraDate(w.started), timeSpentSeconds: Math.round(w.hours * 3600),
            comment: textToAdf(`${SAMPLE_HEADER}${w.author.name}`),
            properties: [{ key: SAMPLE_PROP, value: { ref: i.ref, n: k + 1 } }],
          }, { writeTo: id });
          p.comments[key(k + 1)] = String(res.id);
          await saveNow();
        }
      }
    } catch (e) {
      if (!(e instanceof JiraHttpError)) throw e;
    }

    p.finished = true;
    await saveNow();
    return p;
  }

  /** The Epic Name field, if the project requires it to create an epic (old company-managed projects). Best effort */
  async function epicNameField(projectId: string, epicTypeId: string): Promise<string | null> {
    try {
      const meta = await req('app', 'GET', route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${epicTypeId}?maxResults=200`);
      const f = ((meta?.fields ?? []) as { fieldId?: string; name?: string; required?: boolean; hasDefaultValue?: boolean; schema?: { custom?: string } }[])
        .find((x) => x.required && !x.hasDefaultValue && (x.schema?.custom === 'com.pyxis.greenhopper.jira:gh-epic-label' || x.name === 'Epic Name'));
      return f?.fieldId ?? null;
    } catch (e) {
      if (e instanceof JiraHttpError) return null;
      throw e;
    }
  }

  return { viewer, getIssueBrief, getEpicSnapshot, postQuestionComment, postAnswerComment, findCommentByOp, listProjects, visibleIssues, visibleComments, createSample };
}
