// visibleIssues of the Jira adapter (2026-12-09), with requestJira stubbed.
// The shape of the bulkfetch response ({ issues, issueErrors }) is taken from the docs and is not yet confirmed on a real site.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRest, type Call, type Reply } from './support/fakeRest';

const h = vi.hoisted(() => ({ rest: null as unknown as { handle: (actor: 'app' | 'user', path: string, init?: object) => Promise<unknown> } }));
vi.mock('@forge/api', async (orig) => {
  const a = await orig<typeof import('@forge/api')>();
  const mk = (actor: 'app' | 'user') => () => ({ requestJira: (r: { value: string }, init?: object) => h.rest.handle(actor, r.value, init) });
  return { ...a, default: { ...a.default, asApp: mk('app'), asUser: mk('user') }, asApp: mk('app'), asUser: mk('user') };
});

import { makeForgeJira } from '../../src/adapters/forge/jira';

const BULK = '/rest/api/3/issue/bulkfetch';
let rest: FakeRest;
const jira = () => makeForgeJira({ sleep: async () => undefined, nowMs: () => 1_000_000 });

beforeEach(() => {
  rest = new FakeRest();
  h.rest = rest;
});

const issue = (key: string, o: { security?: unknown } = {}) => ({
  id: String(10000 + Number(key.split('-')[1])), key,
  fields: { project: { id: '1', key: key.split('-')[0] }, ...(o.security !== undefined ? { security: o.security } : {}) },
});

/** Fake Jira: returns what it sees in issues and the rest in issueErrors */
function serve(visible: Record<string, { security?: unknown }>): void {
  rest.on('POST', BULK, (c: Call): Reply => {
    const keys = (c.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys;
    return {
      body: {
        issues: keys.filter((k) => k in visible).map((k) => issue(k, visible[k])),
        issueErrors: keys.filter((k) => !(k in visible)).map((k) => ({ issueIdOrKey: k, errorMessages: ['Issue does not exist or you do not have permission to see it.'] })),
      },
    };
  });
}

describe('visibleIssues (POST /rest/api/3/issue/bulkfetch as the user)', () => {
  it('asks as the user, only for security and project, and returns the keys Jira gives back', async () => {
    serve({ 'PW-1': {}, 'PW-2': {} });
    const seen = await jira().visibleIssues(['PW-1', 'PW-2', 'PW-3']);
    expect([...seen].sort()).toEqual(['PW-1', 'PW-2']);
    expect(rest.calls).toHaveLength(1);
    expect(rest.calls[0]).toMatchObject({ actor: 'user', method: 'POST', path: BULK, body: { issueIdsOrKeys: ['PW-1', 'PW-2', 'PW-3'], fields: ['security', 'project'] } });
  });

  it('a ticket with a security level does not count, even if Jira returns it', async () => {
    serve({ 'PW-1': {}, 'PW-2': { security: { id: '10000', name: 'Staff only' } } });
    expect([...(await jira().visibleIssues(['PW-1', 'PW-2']))]).toEqual(['PW-1']);
  });

  it('asks in chunks of 100 keys, once per distinct key, and never with an empty list', async () => {
    const keys = Array.from({ length: 205 }, (_, k) => `PW-${k + 1}`);
    serve(Object.fromEntries(keys.map((k) => [k, {}])));
    const seen = await jira().visibleIssues([...keys, 'PW-1', '']);
    expect(seen.size).toBe(205);
    expect(rest.calls.map((c) => (c.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys.length)).toEqual([100, 100, 5]);
    rest.calls.length = 0;
    expect((await jira().visibleIssues([])).size).toBe(0);
    expect(rest.calls).toHaveLength(0);
  });

  it('only returns keys it was asked for: the new key of a moved ticket does not stand in for the old one', async () => {
    rest.on('POST', BULK, { body: { issues: [issue('NEW-7')], issueErrors: [] } });
    expect((await jira().visibleIssues(['OLD-7'])).size).toBe(0);
  });

  it('fails closed: an HTTP error, an odd body or a later chunk failing gives an empty set and never throws', async () => {
    rest.on('POST', BULK, { status: 500, body: { errorMessages: ['boom'] } });
    expect((await jira().visibleIssues(['PW-1'])).size).toBe(0);

    rest.on('POST', BULK, { body: { unexpected: true } });
    expect((await jira().visibleIssues(['PW-1'])).size).toBe(0);

    const keys = Array.from({ length: 101 }, (_, k) => `PW-${k + 1}`);
    rest.on('POST', BULK, { body: { issues: keys.slice(0, 100).map((k) => issue(k)), issueErrors: [] } }, { status: 400, body: { errorMessages: ['bad'] } });
    expect((await jira().visibleIssues(keys)).size).toBe(0);
  });

  it('a 429 waits and retries like every other call of the adapter', async () => {
    rest.on('POST', BULK, { status: 429, headers: { 'Retry-After': '1' } }, { body: { issues: [issue('PW-1')], issueErrors: [] } });
    expect([...(await jira().visibleIssues(['PW-1']))]).toEqual(['PW-1']);
    expect(rest.calls).toHaveLength(2);
  });
});
