// What all resolvers share: build the Viewer from the session, call the use case and translate the error.
// Each screen has its own function in the manifest; each function exposes only that screen's resolvers.
import Resolver from '@forge/resolver';
import { MSG } from '../../app/access';
import type { AppDeps } from '../../app/wiring';
import type { Viewer } from '../../core/types';
import { BAD_REQUEST_TEXT, UiError, toUiError } from '../errors';

export type Payload = Record<string, unknown>;
/**
 * What Forge says about the invocation, never the payload. cloudId: the installation's site, from installContext.
 * issueKey: the ticket open in jira:issueContext (context.extension.issue.key, set by Forge based on where the
 * module was opened); null on screens that do not belong to a ticket
 */
export interface Session { cloudId: string | null; issueKey?: string | null }
/** A resolver: receives the test doubles or the adapters, the Viewer the server built, what the UI sent, and the session */
export type ResolverCall = (d: AppDeps, v: Viewer, payload: Payload, s: Session) => Promise<unknown>;
/** deps: built on each call (the adapters read the session of the current invocation). notReady: database without tables */
export interface Edge { deps: () => AppDeps; notReady: (e: unknown) => boolean }
/** The function Forge calls: the one Resolver.getDefinitions() returns */
export type ForgeHandler = ReturnType<Resolver['getDefinitions']>;

const forbidden = (): UiError => new UiError('FORBIDDEN', MSG.forbidden);

/** The viewer: the session's account (context.accountId) and what Jira says about it. Never what the browser sends */
export async function sessionViewer(d: AppDeps, accountId: unknown): Promise<Viewer> {
  if (typeof accountId !== 'string' || accountId === '') throw forbidden();
  const v = await d.jira.viewer();
  if (v.person.key !== accountId) throw forbidden();
  return v;
}

/**
 * The cloudId of an installContext `ari:cloud:jira::site/<cloudId>`, or null. @forge/resolver 2.0.2 takes installContext
 * from backendRuntimePayload (set by Forge), not from the context that travels with the call, the same as accountId.
 */
export function siteOf(installContext: unknown): string | null {
  if (typeof installContext !== 'string') return null;
  const m = /^ari:cloud:[a-z-]+::site\/([A-Za-z0-9-]+)$/.exec(installContext);
  return m ? m[1]! : null;
}

/** The key of the ticket open in the invocation's context (jira:issueContext), or null */
export function issueOf(extension: unknown): string | null {
  const key = (extension as { issue?: { key?: unknown } } | null | undefined)?.issue?.key;
  return typeof key === 'string' && key !== '' ? key : null;
}

export function makeResolver(calls: Record<string, ResolverCall>, edge: Edge): ForgeHandler {
  const resolver = new Resolver();
  for (const [name, run] of Object.entries(calls)) {
    resolver.define(name, async ({ payload, context }) => {
      try {
        const d = edge.deps();
        const c = context as { accountId?: unknown; installContext?: unknown; extension?: unknown } | undefined;
        const v = await sessionViewer(d, c?.accountId);
        // A list (saveRates sends Rate[]) arrives as { items }; anything that is not an object, as {}
        const p: Payload = Array.isArray(payload) ? { items: payload }
          : payload && typeof payload === 'object' ? payload as Payload : {};
        return await run(d, v, p, { cloudId: siteOf(c?.installContext), issueKey: issueOf(c?.extension) });
      } catch (e) {
        throw toUiError(e, edge.notReady);
      }
    });
  }
  return resolver.getDefinitions();
}

/** Only the named fields that arrived: anything else the browser sends does not reach the use case */
export function pick(p: Payload, keys: readonly string[]): Payload {
  const out: Payload = {};
  for (const k of keys) if (p[k] !== undefined) out[k] = p[k];
  return out;
}

/** A non-empty text of up to max characters; otherwise BAD_INPUT */
export function text(p: Payload, key: string, max: number): string {
  const value = p[key];
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw new UiError('BAD_INPUT', BAD_REQUEST_TEXT);
  return value;
}
