// The Jira adapter with requestJira stubbed: each test checks the URL, the method, the body,
// who calls (the app or the user) and how the response is mapped. createSample and the write limit: forgeJiraSample.test.ts.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRest, type Call, type Reply } from './support/fakeRest';
import { questionCommentAdf } from '../../src/core/questions/adf';
import { PARCELWISE, sampleToSnapshot } from '../../src/core/sample/parcelwise';

const h = vi.hoisted(() => ({ rest: null as unknown as { handle: (actor: 'app' | 'user', path: string, init?: object) => Promise<unknown> } }));
vi.mock('@forge/api', async (orig) => {
  const a = await orig<typeof import('@forge/api')>();
  const mk = (actor: 'app' | 'user') => () => ({ requestJira: (r: { value: string }, init?: object) => h.rest.handle(actor, r.value, init) });
  return { ...a, default: { ...a.default, asApp: mk('app'), asUser: mk('user') }, asApp: mk('app'), asUser: mk('user') };
});

import { JiraHttpError, makeForgeJira } from '../../src/adapters/forge/jira';
import { textToAdf } from '../../src/adapters/forge/adf';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fx = (name: string): any => JSON.parse(readFileSync(new URL(`../fixtures/jira/${name}`, import.meta.url), 'utf8'));

const FIELDS = 'summary,description,issuetype,project,status,labels,components,created,resolutiondate,fixVersions,assignee,security,parent,subtasks,creator,reporter';
const BRIEF = 'issuetype,project,status,assignee,security,parent';
const issuePath = (key: string) => `/rest/api/3/issue/${key}?fields=${encodeURIComponent(FIELDS)}&properties=ul.sample`;
const briefPath = (key: string) => `/rest/api/3/issue/${key}?fields=${encodeURIComponent(BRIEF)}&properties=ul.sample`;
const commentsPath = (id: string, startAt = 0) => `/rest/api/3/issue/${id}/comment?startAt=${startAt}&maxResults=100&orderBy=created&expand=properties`;
const worklogsPath = (id: string) => `/rest/api/3/issue/${id}/worklog?startAt=0&maxResults=1000`;
const SEARCH = '/rest/api/3/search/jql';
const CHANGELOG = '/rest/api/3/changelog/bulkfetch';
const MIA = { key: '5b10a2844c20165700ede21g', name: 'Mia Krystof' };

let rest: FakeRest;
let slept: number[];
let clock: number;
const jira = () => makeForgeJira({ sleep: async (ms) => { slept.push(ms); clock += ms; }, nowMs: () => clock });

beforeEach(() => {
  rest = new FakeRest();
  h.rest = rest;
  slept = [];
  clock = 1_000_000;
});

const noComments = { comments: [], startAt: 0, maxResults: 100, total: 0 };
const noWorklogs = { worklogs: [], startAt: 0, maxResults: 1000, total: 0 };

/** The DEMO-1 epic: two pages of children (one with a security level), a subtask, comments over two pages, and hours */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function serveRealEpic(o: { p1?: any } = {}): void {
  rest
    .on('GET', issuePath('DEMO-1'), { body: fx('epic-DEMO-1.json') })
    .on('POST', SEARCH, (c: Call): Reply => {
      const b = c.body as { jql: string; nextPageToken?: string };
      if (b.jql === 'parent = 10001 ORDER BY key ASC') return { body: b.nextPageToken === 'CAEaAggD' ? fx('search-children-p2.json') : o.p1 ?? fx('search-children-p1.json') };
      if (b.jql === 'parent in (10002) ORDER BY key ASC') return { body: fx('search-subtasks.json') };
      return { status: 400, body: { errorMessages: [`unexpected jql ${b.jql}`] } };
    })
    .on('GET', /\/comment\?/, { body: noComments })
    .on('GET', commentsPath('10002', 0), { body: fx('comments-DEMO-2-p1.json') })
    .on('GET', commentsPath('10002', 2), { body: fx('comments-DEMO-2-p2.json') })
    .on('GET', /\/worklog\?/, { body: noWorklogs })
    .on('GET', worklogsPath('10002'), { body: fx('worklogs-DEMO-2.json') })
    .on('GET', '/rest/api/3/project/DEMO/versions', { body: fx('versions-DEMO.json') })
    .on('POST', CHANGELOG, { body: { issueChangeLogs: [], nextPageToken: null } });
}

describe('getEpicSnapshot on a real epic', () => {
  it('reads the epic, every page of children, their subtasks, comments and hours', async () => {
    serveRealEpic();
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s).toMatchObject({ projectKey: 'DEMO', isSample: false, company: null, hoursRead: true });
    expect(s.epic.key).toBe('DEMO-1');
    expect(s.issues.map((i) => i.key)).toEqual(['DEMO-2', 'DEMO-4', 'DEMO-5']);
    const demo2 = s.issues[0]!;
    expect(demo2.comments.map((c) => c.id)).toEqual(['10100', '10102', '10103']);
    expect(demo2.worklogs.map((w) => w.id)).toEqual(['10200', '10201']);
    expect(demo2.done).toBe(true);
    expect(rest.calls.every((c) => c.actor === 'app')).toBe(true);
  });

  it('never asks Jira for its configuration, which would need an admin scope', async () => {
    serveRealEpic();
    await jira().getEpicSnapshot('DEMO-1');
    expect(rest.to('GET', '/rest/api/3/configuration')).toEqual([]);
  });

  it('asks the search for the fields and the sample property, page by page, and the subtasks of children that have them', async () => {
    serveRealEpic();
    await jira().getEpicSnapshot('DEMO-1');
    const base = { fields: FIELDS.split(','), properties: ['ul.sample'], maxResults: 100 };
    expect(rest.to('POST', SEARCH).map((c) => c.body)).toEqual([
      { ...base, jql: 'parent = 10001 ORDER BY key ASC' },
      { ...base, jql: 'parent = 10001 ORDER BY key ASC', nextPageToken: 'CAEaAggD' },
      { ...base, jql: 'parent in (10002) ORDER BY key ASC' },
    ]);
    expect(rest.lines()).toContain(`app GET ${issuePath('DEMO-1')}`);
  });

  it('never reads the comments or hours of a ticket with a security level', async () => {
    serveRealEpic();
    await jira().getEpicSnapshot('DEMO-1');
    expect(rest.calls.filter((c) => c.path.includes('/issue/10003'))).toEqual([]);
  });

  it('reads every page of comments', async () => {
    serveRealEpic();
    await jira().getEpicSnapshot('DEMO-1');
    expect(rest.to('GET', '/rest/api/3/issue/10002/comment').map((c) => c.path)).toEqual([commentsPath('10002', 0), commentsPath('10002', 2)]);
  });

  it('keeps only released versions with a date as releases', async () => {
    serveRealEpic();
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.releases).toEqual([
      { version: '1.10', released: '2026-04-20', notes: 'driver chat and calls with dispatch' },
      { version: '2.0', released: '2026-09-14', notes: 'large fleet support' },
    ]);
  });

  it('throws when a page of comments fails, instead of returning a partial read', async () => {
    serveRealEpic();
    rest.on('GET', commentsPath('10002', 2), { status: 500, body: { errorMessages: ['boom'] } });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toBeInstanceOf(JiraHttpError);
  });

  it('throws when the second page of children fails', async () => {
    serveRealEpic();
    rest.on('POST', SEARCH, (c: Call): Reply => {
      const b = c.body as { nextPageToken?: string };
      return b.nextPageToken ? { status: 503, body: {} } : { body: fx('search-children-p1.json') };
    });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/503/);
  });

  it('waits what Retry-After says on a 429 and tries again', async () => {
    serveRealEpic();
    rest.on('GET', issuePath('DEMO-1'), { status: 429, headers: { 'Retry-After': '3' } }, { body: fx('epic-DEMO-1.json') });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.epic.key).toBe('DEMO-1');
    expect(slept).toEqual([3000]);
  });

  it('does not wait when Retry-After asks for more than 30 s: throws a retryable 429 at once', async () => {
    serveRealEpic();
    rest.on('GET', issuePath('DEMO-1'), { status: 429, headers: { 'Retry-After': '310' } });
    const e = await jira().getEpicSnapshot('DEMO-1').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(JiraHttpError);
    expect(e).toMatchObject({ status: 429, retryAfterMs: 310_000 });
    expect(slept).toEqual([]);
    expect(rest.to('GET', issuePath('DEMO-1'))).toHaveLength(1);
  });

  it('does not wait 45 s on one Retry-After either, even with the 90 s of the call untouched', async () => {
    serveRealEpic();
    rest.on('GET', issuePath('DEMO-1'), { status: 429, headers: { 'Retry-After': '45' } });
    const e = await jira().getEpicSnapshot('DEMO-1').catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 429, retryAfterMs: 45_000 });
    expect(slept).toEqual([]);
  });

  it('keeps the 429 waits of one call within 90 s, counting every request that call makes', async () => {
    serveRealEpic();
    const wait30 = { status: 429, headers: { 'Retry-After': '30' } };
    rest
      .on('GET', issuePath('DEMO-1'), wait30, wait30, { body: fx('epic-DEMO-1.json') })
      .on('POST', SEARCH, wait30, { status: 429, headers: { 'Retry-After': '1' } });
    const e = await jira().getEpicSnapshot('DEMO-1').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(JiraHttpError);
    expect(e).toMatchObject({ status: 429 });
    expect(slept).toEqual([30_000, 30_000, 30_000]);
  });

  it('gives up after three retries on 429', async () => {
    serveRealEpic();
    rest.on('GET', issuePath('DEMO-1'), { status: 429, headers: { 'Retry-After': '1' } });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/429/);
    expect(slept).toEqual([1000, 1000, 1000]);
    expect(rest.to('GET', issuePath('DEMO-1'))).toHaveLength(4);
  });

  it('with time tracking off, learns it from the hours endpoint: reads no hours and says so', async () => {
    serveRealEpic();
    rest.on('GET', /\/worklog\?/, { status: 400, body: { errorMessages: ['Time tracking is disabled.'], errors: {} } });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.hoursRead).toBe(false);
    expect([s.epic, ...s.issues].every((i) => i.worklogs.length === 0)).toBe(true);
  });

  it('refuses an epic with a security level', async () => {
    rest.on('GET', issuePath('DEMO-9'), { body: { ...fx('epic-DEMO-1.json'), key: 'DEMO-9', fields: { ...fx('epic-DEMO-1.json').fields, security: { id: '10100', name: 'Legal' } } } });
    await expect(jira().getEpicSnapshot('DEMO-9')).rejects.toThrow(/security level/);
    expect(rest.calls).toHaveLength(1);
  });

  it('leaves out children from another project, and never reads them', async () => {
    const p1 = fx('search-children-p1.json');
    const other = structuredClone(p1.issues[0]);
    Object.assign(other, { id: '20002', key: 'PRIVATE-2' });
    other.fields.project = { id: '10099', key: 'PRIVATE', name: 'Private' };
    other.fields.subtasks = [];
    p1.issues.push(other);
    serveRealEpic({ p1 });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.issues.map((i) => i.key)).toEqual(['DEMO-2', 'DEMO-4', 'DEMO-5']);
    expect(rest.calls.filter((c) => c.path.includes('/issue/20002'))).toEqual([]);
  });

  it('leaves out a sample ticket moved under a real epic, with its declared comments and hours', async () => {
    const p1 = fx('search-children-p1.json');
    const moved = structuredClone(fx('sample-search-children.json').issues[1]);   // PW-3, ref planner-rewrite
    Object.assign(moved, { key: 'DEMO-9' });
    moved.fields.project = structuredClone(p1.issues[0].fields.project);           // same project as the real epic
    moved.fields.subtasks = [];
    p1.issues.push(moved);
    serveRealEpic({ p1 });
    rest.on('GET', commentsPath(String(moved.id)), { body: fx('sample-comments-PW-3.json') });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.isSample).toBe(false);
    expect(s.issues.map((i) => i.key)).toEqual(['DEMO-2', 'DEMO-4', 'DEMO-5']);
    expect(rest.calls.filter((c) => c.path.includes(`/issue/${moved.id}`))).toEqual([]);
  });

  it('leaves out a sample subtask under a real child', async () => {
    serveRealEpic();
    const subs = fx('search-subtasks.json');
    const sampleSub = structuredClone(subs.issues[0]);
    Object.assign(sampleSub, { id: '10077', key: 'DEMO-77', properties: { 'ul.sample': { ref: 'planner-rewrite' } } });
    subs.issues.push(sampleSub);
    rest.on('POST', SEARCH, (c: Call): Reply => {
      const b = c.body as { jql: string; nextPageToken?: string };
      if (b.jql === 'parent = 10001 ORDER BY key ASC') return { body: b.nextPageToken === 'CAEaAggD' ? fx('search-children-p2.json') : fx('search-children-p1.json') };
      if (b.jql === 'parent in (10002) ORDER BY key ASC') return { body: subs };
      return { status: 400, body: { errorMessages: [`unexpected jql ${b.jql}`] } };
    });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.issues.map((i) => i.key)).toEqual(['DEMO-2', 'DEMO-4', 'DEMO-5']);
    expect(rest.calls.filter((c) => c.path.includes('/issue/10077'))).toEqual([]);
  });

  it('throws when the search says another page follows but gives no token', async () => {
    const p1 = fx('search-children-p1.json');
    delete p1.nextPageToken;
    serveRealEpic({ p1 });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/incomplete/i);
  });

  it('throws when a later page of comments comes back empty while the total says more', async () => {
    serveRealEpic();
    rest.on('GET', commentsPath('10002', 2), { body: { comments: [], startAt: 2, maxResults: 100, total: 4 } });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/incomplete/i);
  });

  it('throws when a page of comments repeats an earlier start', async () => {
    serveRealEpic();
    rest.on('GET', commentsPath('10002', 2), { body: fx('comments-DEMO-2-p1.json') });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/incomplete/i);
  });

  it('throws when a page of comments starts somewhere other than asked, even if the count adds up', async () => {
    serveRealEpic();
    rest.on('GET', commentsPath('10002', 2), { body: { ...fx('comments-DEMO-2-p2.json'), startAt: 3 } });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/incomplete/i);
  });

  it('throws when a page of comments has no total to check against', async () => {
    serveRealEpic();
    const p1 = fx('comments-DEMO-2-p1.json');
    delete p1.total;
    rest.on('GET', commentsPath('10002', 0), { body: p1 });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/incomplete/i);
  });

  it('keeps a comment once when two pages overlap but the total still adds up', async () => {
    serveRealEpic();
    const [c1] = fx('comments-DEMO-2-p1.json').comments;
    const p2 = fx('comments-DEMO-2-p2.json');
    rest.on('GET', commentsPath('10002', 2), { body: { ...p2, comments: [c1, ...p2.comments] } });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.issues[0]!.comments.map((c) => c.id)).toEqual(['10100', '10102', '10103']);
  });

  it('throws when the hours stop before their total', async () => {
    serveRealEpic();
    const w = fx('worklogs-DEMO-2.json');
    rest
      .on('GET', worklogsPath('10002'), { body: { ...w, worklogs: [w.worklogs[0]], maxResults: 1 } })
      .on('GET', '/rest/api/3/issue/10002/worklog?startAt=1&maxResults=1000', { body: { ...w, worklogs: [], startAt: 1, maxResults: 1 } });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toThrow(/incomplete/i);
  });

  it('with the hours endpoint saying time tracking is disabled, reads no hours instead of failing', async () => {
    serveRealEpic();
    rest.on('GET', worklogsPath('10002'), { status: 400, body: { errorMessages: ['Time tracking is disabled.'], errors: {} } });
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.hoursRead).toBe(false);
    expect([s.epic, ...s.issues].every((i) => i.worklogs.length === 0)).toBe(true);
  });

  it('still throws on any other refusal of the hours endpoint', async () => {
    serveRealEpic();
    rest.on('GET', worklogsPath('10002'), { status: 400, body: { errorMessages: ['Something else went wrong.'], errors: {} } });
    await expect(jira().getEpicSnapshot('DEMO-1')).rejects.toBeInstanceOf(JiraHttpError);
  });
});

// 2026-12-09: who wrote each description. A single call to the changelog of the whole epic
// (POST /changelog/bulkfetch, only the description field): with no edits, the creator and the creation date; with
// edits, the last one. If the changelog cannot be read, author and date stay unknown (never the creator)
describe('getEpicSnapshot: who wrote each description', () => {
  const LIA = { accountId: 'acc-lia', displayName: 'Lia Park' };
  const BEN_RAW = { accountId: '5b10ac8d82e05b22cc7d4ef5', displayName: 'Ben Okoro' };
  const SARA_RAW = { accountId: '5b109f2e9729b51b54dc274d', displayName: 'Sara Whitcombe' };
  const edit = (id: string, author: unknown, created: string, field = 'description') =>
    ({ id, author, created, items: [{ field, fieldtype: 'jira', fieldId: field, from: null, fromString: 'old', to: null, toString: 'new' }] });
  const page = (logs: { issueId: string; changeHistories: unknown[] }[], nextPageToken: string | null = null): Reply =>
    ({ body: { issueChangeLogs: logs, nextPageToken } });
  /** The real epic, with LIA as the epic creator */
  const serve = (): void => {
    serveRealEpic();
    const epic = fx('epic-DEMO-1.json');
    epic.fields.creator = LIA;
    rest.on('GET', issuePath('DEMO-1'), { body: epic });
  };

  it('asks the history of the description field once for the whole epic, as the app', async () => {
    serve();
    await jira().getEpicSnapshot('DEMO-1');
    const calls = rest.to('POST', CHANGELOG);
    expect(calls.map((c) => [c.actor, c.body])).toEqual([
      ['app', { issueIdsOrKeys: ['10001', '10002', '10004', '10005'], fieldIds: ['description'], maxResults: 1000 }],
    ]);
  });

  it('never edited: the creator and the creation date; edited: the author and the date of the last edit', async () => {
    serve();
    rest.on('POST', CHANGELOG, page([{ issueId: '10002', changeHistories: [
      edit('900', SARA_RAW, '2026-04-20T09:00:00.000-0300'),
      edit('901', BEN_RAW, '2026-05-02T09:00:00.000-0300'),
      edit('902', SARA_RAW, '2026-05-03T09:00:00.000-0300', 'status'),   // another field: does not count
    ] }]));
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.epic.descriptionSource).toEqual({ author: { key: 'acc-lia', name: 'Lia Park' }, date: '2026-04-06T13:30:00.000Z' });
    expect(s.issues.find((i) => i.key === 'DEMO-2')!.descriptionSource)
      .toEqual({ author: { key: BEN_RAW.accountId, name: 'Ben Okoro' }, date: '2026-05-02T12:00:00.000Z' });
    // DEMO-4 has no creator or reporter: no author, with the creation date
    expect(s.issues.find((i) => i.key === 'DEMO-4')!.descriptionSource).toEqual({ author: null, date: '2026-07-13T14:00:00.000Z' });
  });

  it('follows every page of the history: the last edit wins across pages', async () => {
    serve();
    rest.on('POST', CHANGELOG, (c: Call): Reply => ((c.body as { nextPageToken?: string }).nextPageToken === 'p2'
      ? page([{ issueId: '10002', changeHistories: [edit('903', BEN_RAW, '2026-06-01T09:00:00.000-0300')] }])
      : page([{ issueId: '10002', changeHistories: [edit('900', SARA_RAW, '2026-04-20T09:00:00.000-0300')] }], 'p2')));
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(rest.to('POST', CHANGELOG).map((c) => (c.body as { nextPageToken?: string }).nextPageToken)).toEqual([undefined, 'p2']);
    expect(s.issues.find((i) => i.key === 'DEMO-2')!.descriptionSource)
      .toEqual({ author: { key: BEN_RAW.accountId, name: 'Ben Okoro' }, date: '2026-06-01T12:00:00.000Z' });
  });

  it('an edit without author keeps its date and no author', async () => {
    serve();
    rest.on('POST', CHANGELOG, page([{ issueId: '10002', changeHistories: [edit('904', undefined, '2026-05-02T09:00:00.000-0300')] }]));
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect(s.issues.find((i) => i.key === 'DEMO-2')!.descriptionSource).toEqual({ author: null, date: '2026-05-02T12:00:00.000Z' });
  });

  it.each([
    ['Jira refuses the call', { status: 403, body: { errorMessages: ['no'] } }],
    ['the page has no list of issues', { body: {} }],
    ['an issue comes without its list of changes', { body: { issueChangeLogs: [{ issueId: '10002' }], nextPageToken: null } }],
    ['the next page token repeats', { body: { issueChangeLogs: [], nextPageToken: 'same' } }],
  ])('when %s, every description stays unknown and the snapshot still comes', async (_why, reply) => {
    serve();
    rest.on('POST', CHANGELOG, reply as Reply);
    const s = await jira().getEpicSnapshot('DEMO-1');
    expect([s.epic, ...s.issues].map((i) => i.descriptionSource)).toEqual([s.epic, ...s.issues].map(() => ({ author: null, date: null })));
  });
});

/** The PW-1 sample epic with two children; PW-3 has a loaded comment, the app's question and the judge's answer */
function serveSampleEpic(comments = fx('sample-comments-PW-3.json')): void {
  rest
    .on('GET', issuePath('PW-1'), { body: fx('sample-epic-PW-1.json') })
    .on('POST', SEARCH, { body: fx('sample-search-children.json') })
    .on('GET', /\/comment\?/, { body: noComments })
    .on('GET', commentsPath('10032'), { body: comments });
}

describe('getEpicSnapshot on a sample epic', () => {
  it('reconciles the search with the ids the sample saved on the epic', async () => {
    serveSampleEpic();
    await jira().getEpicSnapshot('PW-1');
    expect(rest.to('POST', SEARCH).map((c) => c.body)).toEqual([
      { jql: 'parent = 10030 ORDER BY key ASC', fields: FIELDS.split(','), properties: ['ul.sample'], maxResults: 100, reconcileIssues: [10031, 10032] },
    ]);
  });

  it('applies the declared authors, dates, releases and hours without calling the hours or versions endpoints', async () => {
    serveSampleEpic();
    const s = await jira().getEpicSnapshot('PW-1');
    expect(s).toMatchObject({ projectKey: 'PW', isSample: true, company: PARCELWISE.company, hoursRead: true, releases: PARCELWISE.releases });
    const rewrite = s.issues.find((i) => i.key === 'PW-3')!;
    expect(rewrite.comments.map((c) => [c.id, c.author.name, c.byApp])).toEqual([
      ['10300', 'Ben Okoro', false], ['10301', 'Uncertainty Ledger', true], ['10302', 'Judge Reviewer', false],
    ]);
    expect(rewrite.worklogs.length).toBeGreaterThan(0);
    expect(rest.to('GET', /\/worklog|\/versions|\/configuration/)).toEqual([]);
  });

  it('reads no description history when every sample ticket keeps its declared description', async () => {
    serveSampleEpic();
    const s = await jira().getEpicSnapshot('PW-1');
    expect(rest.to('POST', CHANGELOG)).toEqual([]);
    const declared = sampleToSnapshot('planner');
    expect(s.epic.descriptionSource).toEqual(declared.epic.descriptionSource);
    expect(s.issues.find((i) => i.key === 'PW-3')!.descriptionSource).toEqual(declared.issues.find((i) => i.id === 'planner-rewrite')!.descriptionSource);
  });

  it('asks the history only for a sample ticket whose description was changed in Jira', async () => {
    serveSampleEpic();
    const children = fx('sample-search-children.json');
    children.issues[1].fields.description = textToAdf('Edited by the reviewer after the load.');
    rest.on('POST', SEARCH, { body: children });
    rest.on('POST', CHANGELOG, { body: { issueChangeLogs: [{ issueId: '10032', changeHistories: [
      { id: '950', author: { accountId: 'acc-judge', displayName: 'Judge Reviewer' }, created: '2026-12-09T12:00:00.000-0300', items: [{ field: 'description', fieldId: 'description' }] },
    ] }], nextPageToken: null } });
    const s = await jira().getEpicSnapshot('PW-1');
    expect(rest.to('POST', CHANGELOG).map((c) => (c.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys)).toEqual([['10032']]);
    expect(s.issues.find((i) => i.key === 'PW-3')!.descriptionSource)
      .toEqual({ author: { key: 'acc-judge', name: 'Judge Reviewer' }, date: '2026-12-09T15:00:00.000Z' });
  });

  it('reads comment properties through the comment list when the comments page leaves them out', async () => {
    const page = fx('sample-comments-PW-3.json');
    const props = new Map(page.comments.map((c: { id: string; properties: unknown }) => [c.id, c.properties]));
    for (const c of page.comments) delete c.properties;
    serveSampleEpic(page);
    rest.on('POST', '/rest/api/3/comment/list?expand=properties', (c: Call): Reply => {
      const ids = (c.body as { ids: number[] }).ids;
      return { body: { isLast: true, maxResults: 50, startAt: 0, total: ids.length, values: ids.map((id) => ({ id: String(id), properties: props.get(String(id)) })) } };
    });
    const s = await jira().getEpicSnapshot('PW-1');
    expect(rest.to('POST', '/rest/api/3/comment/list').map((c) => c.body)).toEqual([{ ids: [10300, 10301, 10302] }]);
    expect(s.issues.find((i) => i.key === 'PW-3')!.comments.map((c) => c.byApp)).toEqual([false, true, false]);
  });

  it('throws when the comment list leaves out a comment whose properties are missing', async () => {
    const page = fx('sample-comments-PW-3.json');
    for (const c of page.comments) delete c.properties;
    serveSampleEpic(page);
    rest.on('POST', '/rest/api/3/comment/list?expand=properties', { body: { isLast: true, maxResults: 50, startAt: 0, total: 1, values: [{ id: '10301', properties: [] }] } });
    await expect(jira().getEpicSnapshot('PW-1')).rejects.toThrow(/properties/i);
  });

  it('reads a comment that the comment list returns without the properties field as having none', async () => {
    const page = fx('sample-comments-PW-3.json');
    for (const c of page.comments) delete c.properties;
    serveSampleEpic(page);
    rest.on('POST', '/rest/api/3/comment/list?expand=properties', (c: Call): Reply => ({
      body: { isLast: true, maxResults: 50, startAt: 0, total: 3, values: (c.body as { ids: number[] }).ids.map((id) => ({ id: String(id) })) },
    }));
    const s = await jira().getEpicSnapshot('PW-1');
    // Without properties there are no marks: none is the app's question or a declared sample comment
    const pw3 = s.issues.find((i) => i.key === 'PW-3')!.comments;
    expect(pw3.map((c) => c.id)).toEqual(['10300', '10301', '10302']);
    expect(pw3.map((c) => c.byApp)).toEqual([false, false, false]);
  });

  it('throws when the comment list call fails', async () => {
    const page = fx('sample-comments-PW-3.json');
    for (const c of page.comments) delete c.properties;
    serveSampleEpic(page);
    rest.on('POST', '/rest/api/3/comment/list?expand=properties', { status: 503, body: {} });
    await expect(jira().getEpicSnapshot('PW-1')).rejects.toBeInstanceOf(JiraHttpError);
  });
});

describe('getIssueBrief', () => {
  const perms = (key: string, have: boolean) => ({ permissions: { [key]: { id: '15', key, name: 'Add Comments', type: 'PROJECT', havePermission: have } } });
  const permsPath = (key: string) => `/rest/api/3/mypermissions?issueKey=${key}&permissions=ADD_COMMENTS`;

  it('finds the epic of a story and whether the user can comment, as the user', async () => {
    rest.on('GET', briefPath('DEMO-2'), { body: fx('issue-DEMO-2.json') }).on('GET', permsPath('DEMO-2'), { body: perms('ADD_COMMENTS', true) });
    const b = await jira().getIssueBrief('DEMO-2', 'user');
    expect(b).toEqual({ id: '10002', key: 'DEMO-2', epicKey: 'DEMO-1', projectKey: 'DEMO', done: true, isSample: false, assignee: MIA, canComment: true });
    expect(rest.lines()).toEqual([`user GET ${briefPath('DEMO-2')}`, `user GET ${permsPath('DEMO-2')}`]);
  });

  it('gives an epic its own key, as the app', async () => {
    rest.on('GET', briefPath('DEMO-1'), { body: fx('epic-DEMO-1.json') }).on('GET', permsPath('DEMO-1'), { body: perms('ADD_COMMENTS', false) });
    const b = await jira().getIssueBrief('DEMO-1', 'app');
    expect(b).toMatchObject({ key: 'DEMO-1', epicKey: 'DEMO-1', done: false, canComment: false });
    expect(rest.calls.every((c) => c.actor === 'app')).toBe(true);
  });

  it('climbs from a subtask to the epic of its parent', async () => {
    const sub = fx('search-subtasks.json').issues[0];
    rest
      .on('GET', briefPath('DEMO-5'), { body: sub })
      .on('GET', `/rest/api/3/issue/DEMO-2?fields=${encodeURIComponent('issuetype,parent')}`, { body: fx('issue-DEMO-2.json') })
      .on('GET', permsPath('DEMO-5'), { body: perms('ADD_COMMENTS', true) });
    expect((await jira().getIssueBrief('DEMO-5', 'user'))?.epicKey).toBe('DEMO-1');
  });

  it('gives a ticket without parent no epic', async () => {
    const raw = fx('issue-DEMO-2.json');
    delete raw.fields.parent;
    rest.on('GET', briefPath('DEMO-2'), { body: raw }).on('GET', permsPath('DEMO-2'), { body: perms('ADD_COMMENTS', true) });
    expect((await jira().getIssueBrief('DEMO-2', 'user'))?.epicKey).toBeNull();
  });

  it('gives null for a ticket that does not exist or cannot be seen', async () => {
    rest.on('GET', briefPath('DEMO-404'), { status: 404, body: { errorMessages: ['Issue does not exist or you do not have permission to see it.'], errors: {} } });
    expect(await jira().getIssueBrief('DEMO-404', 'user')).toBeNull();
    expect(rest.calls).toHaveLength(1);
  });

  it('gives null for a ticket with a security level', async () => {
    rest.on('GET', briefPath('DEMO-3'), { body: fx('search-children-p1.json').issues[1] });
    expect(await jira().getIssueBrief('DEMO-3', 'user')).toBeNull();
  });

  it('marks a sample ticket as sample and done, as declared', async () => {
    rest.on('GET', briefPath('PW-3'), { body: fx('sample-search-children.json').issues[1] }).on('GET', permsPath('PW-3'), { body: perms('ADD_COMMENTS', true) });
    expect(await jira().getIssueBrief('PW-3', 'user')).toMatchObject({ key: 'PW-3', epicKey: 'PW-1', projectKey: 'PW', isSample: true, done: true });
  });
});

describe('viewer and listProjects', () => {
  const project = (key: string, types: { name: string; hierarchyLevel: number }[]) => ({
    self: `https://your-domain.atlassian.net/rest/api/3/project/${key}`, id: `1${key.length}`, key, name: `${key} project`,
    issueTypes: types.map((t, k) => ({ id: String(k), name: t.name, subtask: t.hierarchyLevel < 0, hierarchyLevel: t.hierarchyLevel })),
  });
  // action=browse: only projects with Browse projects, not the ones visible because the user administers them
  const searchPath = (startAt: number) => `/rest/api/3/project/search?action=browse&expand=issueTypes&startAt=${startAt}&maxResults=50`;

  function serveProjects(): void {
    rest
      .on('GET', searchPath(0), { body: { isLast: false, maxResults: 2, startAt: 0, total: 3, values: [
        project('DEMO', [{ name: 'Epic', hierarchyLevel: 1 }, { name: 'Story', hierarchyLevel: 0 }]),
        project('OPS', [{ name: 'Task', hierarchyLevel: 0 }, { name: 'Subtask', hierarchyLevel: -1 }]),
      ] } })
      .on('GET', searchPath(2), { body: { isLast: true, maxResults: 2, startAt: 2, total: 3, values: [project('PW', [{ name: 'Epic', hierarchyLevel: 1 }])] } });
  }

  it('lists every project the user can see, page by page, with whether it has the Epic type', async () => {
    serveProjects();
    expect(await jira().listProjects()).toEqual([
      { key: 'DEMO', name: 'DEMO project', hasEpicType: true },
      { key: 'OPS', name: 'OPS project', hasEpicType: false },
      { key: 'PW', name: 'PW project', hasEpicType: true },
    ]);
    expect(rest.calls.every((c) => c.actor === 'user')).toBe(true);
  });

  it('builds the viewer from the session account, the Jira admin permission and the visible projects', async () => {
    serveProjects();
    rest
      .on('GET', '/rest/api/3/myself', { body: { accountId: MIA.key, accountType: 'atlassian', displayName: MIA.name, active: true } })
      .on('GET', '/rest/api/3/mypermissions?permissions=ADMINISTER', { body: { permissions: { ADMINISTER: { key: 'ADMINISTER', havePermission: true } } } });
    expect(await jira().viewer()).toEqual({ person: MIA, isAdmin: true, projects: ['DEMO', 'OPS', 'PW'] });
    expect(rest.calls.every((c) => c.actor === 'user')).toBe(true);
  });
});

describe('comments the app and the user write', () => {
  const created = { self: 'https://your-domain.atlassian.net/rest/api/3/issue/10002/comment/10400', id: '10400', created: '2026-12-09T10:00:00.000-0300', updated: '2026-12-09T10:00:00.000-0300' };

  it('posts the question as the app, with the question mark property', async () => {
    rest.on('POST', '/rest/api/3/issue/DEMO-2/comment', { status: 201, body: { ...created, author: { accountId: 'app-1', accountType: 'app', displayName: 'Uncertainty Ledger' } } });
    const qs = [{ issue: 'DEMO-2', test: 'experimentation' as const, text: 'What did you try?' }];
    const r = await jira().postQuestionComment('DEMO-2', MIA, qs);
    expect(r).toEqual({ id: '10400', created: '2026-12-09T13:00:00.000Z' });
    expect(rest.calls).toEqual([{ actor: 'app', method: 'POST', path: '/rest/api/3/issue/DEMO-2/comment', body: { body: questionCommentAdf(MIA, qs), properties: [{ key: 'ul.q', value: { v: 1 } }] } }]);
  });

  it('throws when Jira rejects the question, so it stays unpublished', async () => {
    rest.on('POST', '/rest/api/3/issue/DEMO-2/comment', { status: 400, body: { errorMessages: ['Comment body can not be empty!'] } });
    await expect(jira().postQuestionComment('DEMO-2', null, [])).rejects.toBeInstanceOf(JiraHttpError);
  });

  it('posts the answer as the user, with the opId in the ul.op property', async () => {
    rest.on('POST', '/rest/api/3/issue/DEMO-2/comment', { status: 201, body: { ...created, author: { accountId: MIA.key, displayName: MIA.name, accountType: 'atlassian' } } });
    const r = await jira().postAnswerComment('DEMO-2', 'Tried 3.\n(1) Caching', 'op-123');
    expect(r).toEqual({ id: '10400', created: '2026-12-09T13:00:00.000Z', author: MIA });
    expect(rest.calls).toEqual([{ actor: 'user', method: 'POST', path: '/rest/api/3/issue/DEMO-2/comment', body: { body: textToAdf('Tried 3.\n(1) Caching'), properties: [{ key: 'ul.op', value: { opId: 'op-123' } }] } }]);
  });

  it('finds the comment that carries an opId among all pages, and null when none does', async () => {
    const withOp = { ...fx('comments-DEMO-2-p2.json').comments[1], id: '10500', properties: [{ key: 'ul.op', value: { opId: 'op-123' } }] };
    rest
      .on('GET', commentsPath('DEMO-2', 0), { body: { ...fx('comments-DEMO-2-p1.json'), total: 3 } })
      .on('GET', commentsPath('DEMO-2', 2), { body: { comments: [withOp], startAt: 2, maxResults: 2, total: 3 } });
    expect(await jira().findCommentByOp('DEMO-2', 'op-123')).toEqual({ id: '10500', created: '2026-06-26T18:30:00.000Z', author: { key: '5b109f2e9729b51b54dc274d', name: 'Sara Whitcombe' } });
    expect(await jira().findCommentByOp('DEMO-2', 'op-999')).toBeNull();
  });

  it('throws when the lookup by opId cannot read the comments, instead of answering null', async () => {
    rest.on('GET', commentsPath('DEMO-2', 0), { status: 503, body: {} });
    await expect(jira().findCommentByOp('DEMO-2', 'op-123')).rejects.toBeInstanceOf(JiraHttpError);
  });

  it('does not adopt a restricted comment or an internal note that carries the opId', async () => {
    const base = fx('comments-DEMO-2-p2.json').comments[1];
    const op = [{ key: 'ul.op', value: { opId: 'op-123' } }];
    rest.on('GET', commentsPath('DEMO-2', 0), { body: { comments: [
      { ...base, id: '10501', properties: op, visibility: { type: 'role', value: 'Administrators', identifier: 'Administrators' } },
      { ...base, id: '10502', properties: op, jsdPublic: false },
    ], startAt: 0, maxResults: 100, total: 2 } });
    expect(await jira().findCommentByOp('DEMO-2', 'op-123')).toBeNull();
  });

  it('counts writes on one ticket together, whether it is named by key or by id', async () => {
    const ok = { status: 201, body: { ...created, author: { accountId: 'app-1', accountType: 'app', displayName: 'Uncertainty Ledger' } } };
    rest.on('POST', '/rest/api/3/issue/DEMO-2/comment', ok).on('POST', '/rest/api/3/issue/10002/comment', ok);
    const j = jira();
    for (let k = 0; k < 20; k++) await j.postQuestionComment('DEMO-2', null, []);
    expect(slept).toEqual([]);
    await j.postQuestionComment('10002', null, []);
    expect(slept).toEqual([2000]);
  });

  it('gives each call its own 90 s of 429 waits', async () => {
    const wait30 = { status: 429, headers: { 'Retry-After': '30' } };
    const ok = { status: 201, body: { ...created, author: { accountId: 'app-1', accountType: 'app', displayName: 'Uncertainty Ledger' } } };
    rest.on('POST', '/rest/api/3/issue/DEMO-2/comment', wait30, wait30, wait30, ok, wait30, wait30, wait30, ok);
    const j = jira();
    await j.postQuestionComment('DEMO-2', null, []);
    await j.postQuestionComment('DEMO-2', null, []);
    expect(slept).toEqual(Array.from({ length: 6 }, () => 30_000));
  });

  it('counts a write retried after a 429 against the ticket limit', async () => {
    const ok = { status: 201, body: { ...created, author: { accountId: 'app-1', accountType: 'app', displayName: 'Uncertainty Ledger' } } };
    rest.on('POST', '/rest/api/3/issue/DEMO-2/comment', ...Array.from({ length: 19 }, () => ok), { status: 429, headers: { 'Retry-After': '0' } }, ok);
    const j = jira();
    for (let k = 0; k < 20; k++) await j.postQuestionComment('DEMO-2', null, []);
    expect(rest.to('POST', '/rest/api/3/issue/DEMO-2/comment')).toHaveLength(21);
    expect(slept).toEqual([0, 2000]);
  });
});
