// GraphPort over Teamwork Graph: pull requests and deployments linked to a ticket, read on behalf of
// the viewer with api.asUser().requestTeamworkGraph, from the ticket block resolver.
// What a check on a demo site showed (2026-12-09):
// - Every query has a name of the form [company]_[operation], company of 3 letters or more and operation of 4 or more
//   (`ul_*` is rejected with an `errors` inside a 200). Here: uledger_*.
// - Errors can come inside a 200: `errors` is always checked. On error, no response or an unexpected
//   shape, linkedEvidence returns 'unavailable' and never throws.
// - The ticket is named by its ARI: ari:cloud:jira:<cloudId>:issue/<issueId>.
// The first page uses exactly the fields of the query that answered 200 on the site. The
// following pages add `after: String` (the docs of the curated queries confirm it, 2026-12-09: `id: ID!`,
// `first: Int` up to 25 and `after: String`; it was not run on the site because there were no links). Pages of 25.
// The pull request author is not requested: the docs say it is of type `User` but do not document its fields, and an
// invalid field would make the whole query fail. If the graph sends it anyway, it is read. `displayId`,
// `provider { name }` and the deployment's `displayName` are not requested either: they are in the docs but were not tested on the site.
import api, { __getRuntime, getAppContext } from '@forge/api';
import type { GraphPort } from '../../ports';
import type { LinkedItem } from '../../core/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export const GRAPH_OPERATIONS = {
  pullRequests: 'uledger_linkedPullRequests',
  pullRequestsAfter: 'uledger_linkedPullRequestsAfter',
  deployments: 'uledger_linkedDeployments',
  deploymentsAfter: 'uledger_linkedDeploymentsAfter',
} as const;

/** Page limit per query: 8 × 25 = 200 links of each kind. When reached, it keeps what it has */
export const GRAPH_MAX_PAGES = 8;
const PAGE_SIZE = 25;

const PR_FIELD = 'jiraWorkItemLinkedExternalPullRequests';
const DEPLOY_FIELD = 'jiraWorkItemLinkedExternalDeployments';
const PR_NODE = '__typename ... on ExternalPullRequest { id title url status createdAt lastUpdatedAt }';
const DEPLOY_NODE = '__typename ... on ExternalDeployment { id state createdAt lastUpdatedAt url environment { displayName type } }';

const PR_STATES = new Set(['OPEN', 'MERGED', 'DECLINED', 'DRAFT', 'UNKNOWN']);
const DEPLOY_STATES = new Set(['SUCCESSFUL', 'FAILED', 'IN_PROGRESS', 'PENDING', 'ROLLED_BACK', 'CANCELLED', 'UNKNOWN']);
const MAX_TITLE = 500;
const MAX_URL = 2000;
const MAX_ID = 1000;

interface Kind { field: string; node: string; first: string; after: string }
const PULL_REQUESTS: Kind = { field: PR_FIELD, node: PR_NODE, first: GRAPH_OPERATIONS.pullRequests, after: GRAPH_OPERATIONS.pullRequestsAfter };
const DEPLOYMENTS: Kind = { field: DEPLOY_FIELD, node: DEPLOY_NODE, first: GRAPH_OPERATIONS.deployments, after: GRAPH_OPERATIONS.deploymentsAfter };

/** The query for one page. withAfter: false is the exact shape that answered 200 on the demo site */
function queryOf(k: Kind, withAfter: boolean): { query: string; operationName: string } {
  const operationName = withAfter ? k.after : k.first;
  const query = `query ${operationName}($id: ID!${withAfter ? ', $after: String' : ''}) {
  ${k.field}(id: $id, first: ${PAGE_SIZE}${withAfter ? ', after: $after' : ''}) {
    edges { node { ${k.node} } }
    pageInfo { hasNextPage endCursor }
  }
}`;
  return { query, operationName };
}

const isObject = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null);
const date = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

/** Only http(s) links: what comes from the graph ends up in a Link of the block */
function safeUrl(v: unknown): string | null {
  const s = text(v, MAX_URL);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : null;
  } catch {
    return null;
  }
}

/** The author, if the graph sends it: text, or an object with displayName or name */
function authorOf(v: unknown): string | null {
  if (typeof v === 'string') return text(v, MAX_TITLE);
  if (isObject(v)) return text(v.displayName, MAX_TITLE) ?? text(v.name, MAX_TITLE);
  return null;
}

function toPullRequest(node: Record<string, Json>, id: string, issueKey: string): LinkedItem {
  const status = typeof node.status === 'string' && PR_STATES.has(node.status) ? node.status : 'UNKNOWN';
  return {
    issue: issueKey, kind: 'pull_request', id, title: text(node.title, MAX_TITLE) ?? 'Untitled pull request', state: status, detail: null,
    url: safeUrl(node.url), author: authorOf(node.author), date: date(node.lastUpdatedAt) ?? date(node.createdAt),
  };
}

function toDeployment(node: Record<string, Json>, id: string, issueKey: string): LinkedItem {
  const env = isObject(node.environment) ? node.environment : {};
  const type = text(env.type, MAX_TITLE);
  const state = typeof node.state === 'string' && DEPLOY_STATES.has(node.state) ? node.state : 'UNKNOWN';
  return {
    issue: issueKey, kind: 'deployment', id, title: text(env.displayName, MAX_TITLE) ?? type ?? 'Unknown environment', state, detail: type,
    url: safeUrl(node.url), author: null, date: date(node.lastUpdatedAt) ?? date(node.createdAt),
  };
}

interface Page { nodes: unknown[]; next: string | null }

/**
 * Logs to the Forge log why a query failed (2026-12-09: the block said "not available" on the site and there was no way
 * to know why). Only the status, and the type and path of each graph error: never the message text, titles, people or URLs
 */
function fail(k: Kind, why: string): null {
  console.error(`graph: ${k.field} unavailable: ${why}`);
  return null;
}

function errorKinds(errors: unknown): string {
  const list = Array.isArray(errors) ? errors : [errors];
  return list.slice(0, 3).map((e) => {
    const x = isObject(e) ? e : {};
    const ext = isObject(x.extensions) ? x.extensions : {};
    const kind = [ext.classification, ext.errorType, ext.statusCode].filter((v) => typeof v === 'string' || typeof v === 'number').join('/');
    // Only the error type and path (field names and indexes). The message text can carry content or URLs: it is left out
    const path = Array.isArray(x.path) ? x.path.filter((v) => typeof v === 'string' || typeof v === 'number').map(String).join('/') : '';
    return `${kind || 'unknown'} at ${path || '-'}`;
  }).join(' | ');
}

/**
 * true if every error is a null node inside edges (NullValueInNonNullableField at <field>/edges/<i>/node).
 * On the site, on 2026-12-10, this is how the graph answered for an already indexed pull request while the GitHub connector
 * was syncing permissions: it is a link the viewer cannot see. It is skipped (mapAll leaves out the node without id)
 */
function onlyHiddenNodes(errors: unknown, field: string): boolean {
  if (!Array.isArray(errors) || errors.length === 0) return false;
  return errors.every((e) => {
    if (!isObject(e) || !isObject(e.extensions) || e.extensions.classification !== 'NullValueInNonNullableField') return false;
    const p = e.path;
    return Array.isArray(p) && p.length === 4 && p[0] === field && p[1] === 'edges' && typeof p[2] === 'number' && p[3] === 'node';
  });
}

/** One page, or null if it is unusable: exception, status other than 200, body that is not JSON, `errors`, or no edges */
async function readPage(k: Kind, issueAri: string, after: string | null): Promise<Page | null> {
  const { query, operationName } = queryOf(k, after !== null);
  const variables = after === null ? { id: issueAri } : { id: issueAri, after };
  let body: Json;
  try {
    const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
    if (res.status !== 200) return fail(k, `status ${res.status}`);
    body = JSON.parse(await res.text());
  } catch (e) {
    return fail(k, `threw ${e instanceof Error ? e.name : typeof e}`);
  }
  if (!isObject(body)) return fail(k, 'body is not an object');
  const errors = body.errors;
  if (errors !== undefined && errors !== null && !(Array.isArray(errors) && errors.length === 0) && !onlyHiddenNodes(errors, k.field)) {
    return fail(k, `errors ${errorKinds(errors)}`);
  }
  const c = isObject(body.data) ? body.data[k.field] : null;
  if (!isObject(c) || !Array.isArray(c.edges)) return fail(k, 'no edges');
  const info = isObject(c.pageInfo) ? c.pageInfo : {};
  const next = info.hasNextPage === true && typeof info.endCursor === 'string' && info.endCursor !== '' ? info.endCursor : null;
  return { nodes: c.edges.map((e: unknown) => (isObject(e) ? e.node : null)), next };
}

/** Every page until hasNextPage is false (or the limit, or a cursor that does not move). null if any page fails */
async function readAll(k: Kind, issueAri: string): Promise<unknown[] | null> {
  const nodes: unknown[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  for (let n = 0; n < GRAPH_MAX_PAGES; n++) {
    const page: Page | null = await readPage(k, issueAri, after);
    if (!page) return null;
    nodes.push(...page.nodes);
    if (page.next === null || seen.has(page.next)) break;
    seen.add(page.next);
    after = page.next;
  }
  return nodes;
}

function mapAll(nodes: unknown[], issueKey: string, to: typeof toPullRequest): LinkedItem[] {
  const out: LinkedItem[] = [];
  const ids = new Set<string>();
  for (const node of nodes) {
    if (!isObject(node)) continue;
    const id = text(node.id, MAX_ID);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    out.push(to(node, id, issueKey));
  }
  return out;
}

const SITE_ARI = /^ari:cloud:[a-z-]+::site\/([A-Za-z0-9-]+)$/;
const CLOUD_ID = /^[A-Za-z0-9-]+$/;

/**
 * The cloudId of this invocation's site, from the Forge runtime: first the installation (getAppContext), then the
 * contextAri (`ari:cloud:jira::site/<cloudId>`, the same format as installContext). null outside Forge or if missing.
 */
function siteCloudId(): string | null {
  try {
    for (const c of getAppContext().installation?.contexts ?? []) {
      const id = (c as { cloudId?: unknown } | null)?.cloudId;
      if (typeof id === 'string' && CLOUD_ID.test(id)) return id;
    }
  } catch { /* outside the runtime */ }
  try {
    const ari: unknown = __getRuntime().contextAri;
    const m = typeof ari === 'string' ? SITE_ARI.exec(ari) : null;
    if (m) return m[1]!;
  } catch { /* outside the runtime */ }
  return null;
}

export function makeForgeGraph(): GraphPort {
  return {
    async linkedEvidence(issueId: string, issueKey: string): Promise<LinkedItem[] | 'unavailable'> {
      try {
        if (!/^\d+$/.test(issueId)) return 'unavailable';
        const cloudId = siteCloudId();
        if (!cloudId) {
          console.error('graph: unavailable: no cloudId in the Forge runtime');
          return 'unavailable';
        }
        const issueAri = `ari:cloud:jira:${cloudId}:issue/${issueId}`;
        const [prs, deployments] = await Promise.all([readAll(PULL_REQUESTS, issueAri), readAll(DEPLOYMENTS, issueAri)]);
        if (!prs || !deployments) return 'unavailable';
        return [...mapAll(prs, issueKey, toPullRequest), ...mapAll(deployments, issueKey, toDeployment)];
      } catch (e) {
        console.error(`graph: unavailable: threw ${e instanceof Error ? e.name : typeof e}`);
        return 'unavailable';
      }
    },
  };
}
