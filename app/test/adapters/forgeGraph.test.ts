// makeForgeGraph with requestTeamworkGraph stubbed. What a check on a demo site showed (2026-12-09): the operation
// name must have the shape [company]_[operation] (3 and 4 letters or more), and errors can come inside a 200.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkedItem } from '../../src/core/types';

type Reply = { status?: number; body?: unknown; raw?: string } | Error;
interface GraphCall { actor: 'user' | 'app'; query: string; variables: Record<string, unknown>; operationName: string }

const h = vi.hoisted(() => ({
  calls: [] as { actor: 'user' | 'app'; query: string; variables: Record<string, unknown>; operationName: string }[],
  reply: ((_c: unknown) => ({ status: 200, body: {} })) as (c: { query: string; variables: Record<string, unknown>; operationName: string }) => unknown,
  runtime: { contexts: [{ cloudId: 'cloud-123' }] as unknown[] | undefined, contextAri: 'ari:cloud:jira::site/cloud-123' as unknown },
}));

vi.mock('@forge/api', async (orig) => {
  const a = await orig<typeof import('@forge/api')>();
  const mk = (actor: 'user' | 'app') => () => ({
    requestTeamworkGraph: async (query: string, variables: Record<string, unknown>, operationName: string) => {
      h.calls.push({ actor, query, variables: structuredClone(variables), operationName });
      const r = h.reply({ query, variables, operationName }) as Reply;
      if (r instanceof Error) throw r;
      const text = r.raw ?? JSON.stringify(r.body ?? null);
      return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, text: async () => text, json: async () => JSON.parse(text) };
    },
  });
  const getAppContext = () => ({ installation: h.runtime.contexts === undefined ? undefined : { contexts: h.runtime.contexts } });
  const __getRuntime = () => ({ contextAri: h.runtime.contextAri });
  return { ...a, default: { ...a.default, asApp: mk('app'), asUser: mk('user') }, asApp: mk('app'), asUser: mk('user'), getAppContext, __getRuntime };
});

import { GRAPH_MAX_PAGES, GRAPH_OPERATIONS, makeForgeGraph } from '../../src/adapters/forge/graph';

const ISSUE_ARI = 'ari:cloud:jira:cloud-123:issue/10002';
const PRS = 'jiraWorkItemLinkedExternalPullRequests';
const DEPLOYS = 'jiraWorkItemLinkedExternalDeployments';

const prNode = (n: number, over: Record<string, unknown> = {}) => ({
  __typename: 'ExternalPullRequest', id: `ari:pr:${n}`, title: `PW-1502 Rewrite planner core, try ${n}`, url: `https://github.com/acme/planner/pull/${n}`,
  status: 'DECLINED', createdAt: '2026-05-01T10:00:00.000Z', lastUpdatedAt: `2026-05-1${n % 10}T10:00:00.000Z`, ...over,
});
const deployNode = (n: number, over: Record<string, unknown> = {}) => ({
  __typename: 'ExternalDeployment', id: `ari:deploy:${n}`, state: 'SUCCESSFUL', createdAt: '2026-05-20T08:00:00.000Z',
  lastUpdatedAt: '2026-05-20T08:05:00.000Z', url: `https://ci.example.com/deploy/${n}`, environment: { displayName: 'production-eu', type: 'PRODUCTION' }, ...over,
});

const conn = (nodes: unknown[], next: string | null = null) => ({ edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: next !== null, endCursor: next } });
const ok = (field: string, c: unknown) => ({ status: 200, body: { data: { [field]: c } } });

/** Answers each query by its root field: by default, both empty */
function serve(o: { prs?: (c: GraphCall) => Reply; deploys?: (c: GraphCall) => Reply } = {}) {
  h.reply = (c) => {
    const call = c as GraphCall;
    if (call.query.includes(PRS)) return o.prs ? o.prs(call) : ok(PRS, conn([]));
    if (call.query.includes(DEPLOYS)) return o.deploys ? o.deploys(call) : ok(DEPLOYS, conn([]));
    return { status: 200, body: { errors: [{ message: 'unexpected query' }] } };
  };
}

const graph = () => makeForgeGraph();
const prCalls = () => h.calls.filter((c) => c.query.includes(PRS));

beforeEach(() => {
  h.calls.length = 0;
  h.runtime.contexts = [{ cloudId: 'cloud-123' }];
  h.runtime.contextAri = 'ari:cloud:jira::site/cloud-123';
  serve();
});

describe('makeForgeGraph: the queries', () => {
  it('asks as the user, with the ticket ARI, 25 at a time and with uledger_* names', async () => {
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toEqual([]);
    expect(h.calls).toHaveLength(2);
    for (const c of h.calls) {
      expect(c.actor).toBe('user');
      expect(c.variables).toEqual({ id: ISSUE_ARI });
      expect(c.operationName).toMatch(/^[a-z]{3,}_[A-Za-z]{4,}$/);
      expect(c.operationName.startsWith('uledger_')).toBe(true);
      expect(c.query).toContain(`query ${c.operationName}(`);
      expect(c.query).toContain('first: 25');
      expect(c.query).toContain('pageInfo { hasNextPage endCursor }');
    }
  });

  it('every operation name has the shape the graph requires: [company]_[operation], 3 and 4 letters or more, up to 100', () => {
    const names = Object.values(GRAPH_OPERATIONS);
    expect(names.length).toBeGreaterThanOrEqual(4);
    for (const n of names) {
      expect(n).toMatch(/^[a-z]{3,}_[A-Za-z]{4,}$/);
      expect(n.length).toBeLessThanOrEqual(100);
    }
    expect(new Set(names).size).toBe(names.length);
  });

  it('the first page uses the query that answered 200 on the demo site, without after', async () => {
    await graph().linkedEvidence('10002', 'PW-1502');
    const pr = prCalls()[0]!;
    expect(pr.query).not.toContain('after');
    expect(pr.query).toContain('... on ExternalPullRequest { id title url status createdAt lastUpdatedAt }');
    const dep = h.calls.find((c) => c.query.includes(DEPLOYS))!;
    expect(dep.query).not.toContain('after');
    expect(dep.query).toContain('... on ExternalDeployment { id state createdAt lastUpdatedAt url environment { displayName type } }');
  });
});

describe('makeForgeGraph: what it returns', () => {
  it('a pull request: title, state, link and lastUpdatedAt; a deployment: environment, type, state and date', async () => {
    serve({ prs: () => ok(PRS, conn([prNode(1)])), deploys: () => ok(DEPLOYS, conn([deployNode(88)])) });
    const out = await graph().linkedEvidence('10002', 'PW-1502');
    expect(out).toEqual<LinkedItem[]>([
      { issue: 'PW-1502', kind: 'pull_request', id: 'ari:pr:1', title: 'PW-1502 Rewrite planner core, try 1', state: 'DECLINED', detail: null,
        url: 'https://github.com/acme/planner/pull/1', author: null, date: '2026-05-11T10:00:00.000Z' },
      { issue: 'PW-1502', kind: 'deployment', id: 'ari:deploy:88', title: 'production-eu', state: 'SUCCESSFUL', detail: 'PRODUCTION',
        url: 'https://ci.example.com/deploy/88', author: null, date: '2026-05-20T08:05:00.000Z' },
    ]);
  });

  it('pages 25 at a time until hasNextPage false, with the cursor of the previous page', async () => {
    serve({
      prs: (c) => {
        if (c.variables.after === undefined) return ok(PRS, conn([prNode(1), prNode(2)], 'c1'));
        if (c.variables.after === 'c1') return ok(PRS, conn([prNode(3)], 'c2'));
        return ok(PRS, conn([prNode(4)]));
      },
    });
    const out = await graph().linkedEvidence('10002', 'PW-1502');
    expect((out as LinkedItem[]).map((i) => i.id)).toEqual(['ari:pr:1', 'ari:pr:2', 'ari:pr:3', 'ari:pr:4']);
    const calls = prCalls();
    expect(calls.map((c) => c.variables)).toEqual([{ id: ISSUE_ARI }, { id: ISSUE_ARI, after: 'c1' }, { id: ISSUE_ARI, after: 'c2' }]);
    expect(calls[0]!.operationName).not.toBe(calls[1]!.operationName);
    expect(calls[1]!.query).toContain('$after: String');
    expect(calls[1]!.query).toContain('after: $after');
    expect(calls[1]!.query).toContain(`query ${calls[1]!.operationName}(`);
  });

  it('stops if the cursor does not advance, if it is missing, or at the page limit, with what it already has', async () => {
    serve({ prs: () => ok(PRS, conn([prNode(1)], 'same')) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toHaveLength(1);
    expect(prCalls()).toHaveLength(2);

    h.calls.length = 0;
    serve({ prs: () => ({ status: 200, body: { data: { [PRS]: { edges: [{ node: prNode(1) }], pageInfo: { hasNextPage: true, endCursor: null } } } } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toHaveLength(1);
    expect(prCalls()).toHaveLength(1);

    h.calls.length = 0;
    let n = 0;
    serve({ prs: () => { n++; return ok(PRS, conn([prNode(n)], `c${n}`)); } });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toHaveLength(GRAPH_MAX_PAGES);
    expect(prCalls()).toHaveLength(GRAPH_MAX_PAGES);
  });

  it('defensive reading: what is missing stays null, no id is skipped, an unknown state is UNKNOWN, only http(s) links', async () => {
    serve({
      prs: () => ok(PRS, { edges: [
        { node: { id: 'ari:pr:bare' } },
        { node: null },
        null,
        { node: { title: 'no id' } },
        { node: prNode(2, { status: 'SOMETHING_NEW', url: 'javascript:alert(1)', lastUpdatedAt: 'not a date', createdAt: '2026-05-02T00:00:00.000Z' }) },
        { node: prNode(2) },
      ], pageInfo: { hasNextPage: false, endCursor: null } }),
      deploys: () => ok(DEPLOYS, conn([{ id: 'ari:deploy:bare' }, deployNode(9, { environment: { type: 'STAGING' }, state: 42 })])),
    });
    const out = await graph().linkedEvidence('10002', 'PW-1502') as LinkedItem[];
    expect(out).toEqual<LinkedItem[]>([
      { issue: 'PW-1502', kind: 'pull_request', id: 'ari:pr:bare', title: 'Untitled pull request', state: 'UNKNOWN', detail: null, url: null, author: null, date: null },
      { issue: 'PW-1502', kind: 'pull_request', id: 'ari:pr:2', title: 'PW-1502 Rewrite planner core, try 2', state: 'UNKNOWN', detail: null, url: null, author: null, date: '2026-05-02T00:00:00.000Z' },
      { issue: 'PW-1502', kind: 'deployment', id: 'ari:deploy:bare', title: 'Unknown environment', state: 'UNKNOWN', detail: null, url: null, author: null, date: null },
      { issue: 'PW-1502', kind: 'deployment', id: 'ari:deploy:9', title: 'STAGING', state: 'UNKNOWN', detail: 'STAGING', url: 'https://ci.example.com/deploy/9', author: null, date: '2026-05-20T08:05:00.000Z' },
    ]);
  });

  it('if the graph ever sends the author, it reads it (name or displayName)', async () => {
    serve({ prs: () => ok(PRS, conn([prNode(1, { author: { displayName: 'Ben Okoro' } }), prNode(2, { author: { name: 'Kim Lee' } }), prNode(3, { author: 7 })])) });
    const out = await graph().linkedEvidence('10002', 'PW-1502') as LinkedItem[];
    expect(out.map((i) => i.author)).toEqual(['Ben Okoro', 'Kim Lee', null]);
  });
});

describe('makeForgeGraph: no useful answer is unavailable, never throws', () => {
  it('an errors inside a 200, in either of the two queries', async () => {
    serve({ prs: () => ({ status: 200, body: { errors: [{ message: 'You must set an operation name of the shape `[company]_[operation]`' }], data: null } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
    serve({ deploys: () => ({ status: 200, body: { data: { [DEPLOYS]: conn([]) }, errors: [{ message: 'DataFetchingException' }] } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
  });

  it('logs why it failed (status, or error type and path), without the message text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      serve({ prs: () => ({ status: 200, body: { errors: [{ message: `Forbidden for ${ISSUE_ARI} at https://x.example/secret`, path: [PRS, 'edges', 0, 'node'], extensions: { classification: 'Forbidden', statusCode: 403 } }], data: null } }) });
      await graph().linkedEvidence('10002', 'PW-1502');
      serve({ deploys: () => ({ status: 401, body: null }) });
      await graph().linkedEvidence('10002', 'PW-1502');
      const lines = log.mock.calls.map((c) => String(c[0]));
      expect(lines).toContain(`graph: ${PRS} unavailable: errors Forbidden/403 at ${PRS}/edges/0/node`);
      expect(lines).toContain(`graph: ${DEPLOYS} unavailable: status 401`);
      expect(lines.join('\n')).not.toMatch(/cloud-123|example|Forbidden for/);
    } finally {
      log.mockRestore();
    }
  });

  // On the site, 2026-12-10: with the GitHub connector syncing permissions, the graph returns the edge with a null
  // node and a NullValueInNonNullableField at that path (the object was already indexed). It is a link the viewer cannot
  // see yet: it is skipped, and the rest is shown
  it('a node that is null because of permissions (NullValueInNonNullableField at edges[i].node) is skipped, without turning unavailable', async () => {
    const nullNode = (i: number) => ({ message: 'non null', path: [PRS, 'edges', i, 'node'], extensions: { classification: 'NullValueInNonNullableField' } });
    serve({ prs: () => ({ status: 200, body: { data: { [PRS]: { edges: [null, { node: prNode(2) }], pageInfo: { hasNextPage: false, endCursor: null } } }, errors: [nullNode(0)] } }) });
    const got = await graph().linkedEvidence('10002', 'PW-1502');
    expect(got).not.toBe('unavailable');
    expect((got as LinkedItem[]).map((i) => i.kind)).toEqual(['pull_request']);
    serve({ prs: () => ({ status: 200, body: { data: { [PRS]: { edges: [null], pageInfo: { hasNextPage: false, endCursor: null } } }, errors: [nullNode(0)] } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toEqual([]);
  });

  it('another error next to the null nodes, or a null outside edges, is still unavailable', async () => {
    const edgesNull = { data: { [PRS]: { edges: [null], pageInfo: { hasNextPage: false, endCursor: null } } } };
    serve({ prs: () => ({ status: 200, body: { ...edgesNull, errors: [{ message: 'x', path: [PRS, 'edges', 0, 'node'], extensions: { classification: 'NullValueInNonNullableField' } }, { message: 'boom' }] } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
    serve({ prs: () => ({ status: 200, body: { ...edgesNull, errors: [{ message: 'x', path: [PRS], extensions: { classification: 'NullValueInNonNullableField' } }] } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
  });

  it('an errors on a later page too', async () => {
    serve({ prs: (c) => (c.variables.after === undefined ? ok(PRS, conn([prNode(1)], 'c1')) : { status: 200, body: { errors: [{ message: 'boom' }] } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
  });

  it('an empty or null errors is not an error', async () => {
    serve({ prs: () => ({ status: 200, body: { data: { [PRS]: conn([prNode(1)]) }, errors: [] } }), deploys: () => ({ status: 200, body: { data: { [DEPLOYS]: conn([]) }, errors: null } }) });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toHaveLength(1);
  });

  it('a status other than 200, a body that is not JSON, no data or no edges', async () => {
    for (const r of [
      { status: 403, body: { message: 'forbidden' } },
      { status: 500, raw: 'oops' },
      { status: 200, raw: '<html>' },
      { status: 200, body: null },
      { status: 200, body: { data: null } },
      { status: 200, body: { data: { [PRS]: null } } },
      { status: 200, body: { data: { [PRS]: { pageInfo: { hasNextPage: false } } } } },
      { status: 200, body: { errors: 'bad' } },
    ]) {
      serve({ prs: () => r });
      expect(await graph().linkedEvidence('10002', 'PW-1502'), JSON.stringify(r)).toBe('unavailable');
    }
  });

  it('if the call throws', async () => {
    serve({ prs: () => new Error('network down') });
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
  });

  it('without a cloudId in the runtime it asks nothing', async () => {
    h.runtime.contexts = undefined;
    h.runtime.contextAri = undefined;
    expect(await graph().linkedEvidence('10002', 'PW-1502')).toBe('unavailable');
    expect(h.calls).toHaveLength(0);
  });

  it('a ticket id that is not numeric is not sent', async () => {
    expect(await graph().linkedEvidence('10002/../x', 'PW-1502')).toBe('unavailable');
    expect(h.calls).toHaveLength(0);
  });
});

describe('makeForgeGraph: the site cloudId', () => {
  it('comes from the installation (getAppContext) and, if missing, from the runtime contextAri', async () => {
    h.runtime.contexts = [{ workspaceId: 'w' }, { cloudId: 'cloud-abc' }];
    await graph().linkedEvidence('10002', 'PW-1502');
    expect(h.calls[0]!.variables.id).toBe('ari:cloud:jira:cloud-abc:issue/10002');

    h.calls.length = 0;
    h.runtime.contexts = [];
    h.runtime.contextAri = 'ari:cloud:jira::site/cloud-xyz';
    await graph().linkedEvidence('10002', 'PW-1502');
    expect(h.calls[0]!.variables.id).toBe('ari:cloud:jira:cloud-xyz:issue/10002');
  });
});
