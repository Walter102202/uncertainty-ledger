// Helpers for the edge tests: invoke a manifest function the way Forge does.
import type { Viewer } from '../../src/core/types';
import type { Edge, ForgeHandler } from '../../src/entry/resolvers/kit';
import { world, type World } from '../app/world';

/**
 * What Forge passes to the manifest function when the UI invokes a resolver (@forge/resolver 2.x shape).
 * site: the cloudId of the installation, which Forge puts in backendRuntimePayload.installContext. contextCloudId: a cloudId
 * that comes with the call, in the context that @forge/resolver does not rewrite.
 */
export function call(fn: ForgeHandler, name: string, payload: unknown, accountId: string | undefined,
  o: { site?: string; contextCloudId?: string; contextIssue?: string } = {}): Promise<unknown> {
  const backend: Record<string, unknown> = accountId ? { principal: { accountId } } : {};
  if (o.site) backend.installContext = `ari:cloud:jira::site/${o.site}`;
  // contextIssue: the open ticket, as Forge puts it in jira:issueContext (context.extension.issue)
  const context: Record<string, unknown> = {
    extension: o.contextIssue ? { type: 'jira:issueContext', issue: { key: o.contextIssue, id: '10002', type: 'Story' } } : { type: 'test' },
  };
  if (o.contextCloudId) context.cloudId = o.contextCloudId;
  return fn({ call: { functionKey: name, payload }, context }, backend);
}

/** The message the promise rejects with, or 'resolved' */
export async function rejection(p: Promise<unknown>): Promise<string> {
  try { await p; return 'resolved'; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

/** The code in front of the message, or null if it resolved */
export async function codeOf(p: Promise<unknown>): Promise<string | null> {
  const m = await rejection(p);
  return m === 'resolved' ? null : m.split(':')[0]!;
}

/** Puts the session of `as` in a test world (test/app/world.ts) and returns the edge pointing to its fakes */
export function edgeFor(w: World, as: Viewer): Edge {
  w.f.jira.setViewer(as);
  return { deps: () => w.d, notReady: () => false };
}

/** A new test world with the session of `as` */
export function edgeWorld(as: Viewer, o: { now?: string } = {}): { w: World; edge: Edge } {
  const w = world(o);
  return { w, edge: edgeFor(w, as) };
}
