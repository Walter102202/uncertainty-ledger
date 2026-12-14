// visibleComments of the Jira adapter (2026-12-09), with requestJira stubbed.
// GET /rest/api/3/issue/{issueIdOrKey}/comment (REST v3 doc "Get comments", read on 2026-12-09): as the user, Jira only
// returns the comments they can see (if the comment has restricted visibility, only to members of the group or
// role). PageOfComments { comments, startAt, maxResults, total }; maxResults defaults to 100; orderBy created | -created | +created.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRest, type Call, type Reply } from './support/fakeRest';

const h = vi.hoisted(() => ({ rest: null as unknown as { handle: (actor: 'app' | 'user', path: string, init?: object) => Promise<unknown> } }));
vi.mock('@forge/api', async (orig) => {
  const a = await orig<typeof import('@forge/api')>();
  const mk = (actor: 'app' | 'user') => () => ({ requestJira: (r: { value: string }, init?: object) => h.rest.handle(actor, r.value, init) });
  return { ...a, default: { ...a.default, asApp: mk('app'), asUser: mk('user') }, asApp: mk('app'), asUser: mk('user') };
});

import { makeForgeJira } from '../../src/adapters/forge/jira';

const COMMENTS = /^\/rest\/api\/3\/issue\/PW-1\/comment\?/;
let rest: FakeRest;
const jira = () => makeForgeJira({ sleep: async () => undefined, nowMs: () => 1_000_000 });

beforeEach(() => {
  rest = new FakeRest();
  h.rest = rest;
});

/** Fake Jira with `total` visible comments (ids 1..total, newest first), in pages of maxResults */
function serve(total: number): void {
  rest.on('GET', COMMENTS, (c: Call): Reply => {
    const q = new URLSearchParams(c.path.split('?')[1]);
    const startAt = Number(q.get('startAt'));
    const max = Number(q.get('maxResults'));
    const ids = Array.from({ length: total }, (_, k) => String(total - k));
    return { body: { startAt, maxResults: max, total, comments: ids.slice(startAt, startAt + max).map((id) => ({ id, body: {} })) } };
  });
}

describe('visibleComments (GET /rest/api/3/issue/{key}/comment as the user)', () => {
  it('asks as the user, newest first, and returns the comment ids Jira gives back', async () => {
    serve(3);
    expect([...(await jira().visibleComments('PW-1'))].sort()).toEqual(['1', '2', '3']);
    expect(rest.lines()).toEqual(['user GET /rest/api/3/issue/PW-1/comment?startAt=0&maxResults=100&orderBy=-created']);
  });

  it('follows the pages until total, and stops at the cap: older comments past it count as not visible', async () => {
    serve(250);
    expect((await jira().visibleComments('PW-1')).size).toBe(250);
    expect(rest.calls.map((c) => new URLSearchParams(c.path.split('?')[1]).get('startAt'))).toEqual(['0', '100', '200']);
    rest.calls.length = 0;
    serve(1200);
    const seen = await jira().visibleComments('PW-1');
    expect(rest.calls).toHaveLength(5);
    expect(seen.size).toBe(500);
    expect(seen.has('1200')).toBe(true);
    expect(seen.has('1')).toBe(false);
  });

  it('fails closed: an HTTP error, an odd body or an empty page short of total gives an empty set and never throws', async () => {
    rest.on('GET', COMMENTS, { status: 500, body: { errorMessages: ['boom'] } });
    expect((await jira().visibleComments('PW-1')).size).toBe(0);
    rest.on('GET', COMMENTS, { status: 404, body: { errorMessages: ['Issue does not exist or you do not have permission to see it.'] } });
    expect((await jira().visibleComments('PW-1')).size).toBe(0);
    rest.on('GET', COMMENTS, { body: { unexpected: true } });
    expect((await jira().visibleComments('PW-1')).size).toBe(0);
    rest.on('GET', COMMENTS, { body: { startAt: 0, maxResults: 100, total: 5, comments: [] } });
    expect((await jira().visibleComments('PW-1')).size).toBe(0);
    expect((await jira().visibleComments('')).size).toBe(0);
  });
});
