import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/app/access';
import type { Viewer } from '../../src/core/types';
import { UiError } from '../../src/entry/errors';
import { makeResolver, pick, sessionViewer, siteOf, text, type ResolverCall } from '../../src/entry/resolvers/kit';
import { ANA, world } from '../app/world';
import { call, rejection } from './support';

afterEach(() => { vi.restoreAllMocks(); });

describe('sessionViewer: the server builds the Viewer from the session, never from the browser', () => {
  it('returns the Viewer that Jira gives for the account in the session', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA, isAdmin: false, projects: ['PW'] });
    expect(await sessionViewer(w.d, ANA.key)).toEqual({ person: ANA, isAdmin: false, projects: ['PW'] });
  });

  it('refuses a call without an account in the session, without asking Jira', async () => {
    const w = world();
    const asked = vi.spyOn(w.f.jira, 'viewer');
    const e = await sessionViewer(w.d, undefined).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(UiError);
    expect((e as UiError).code).toBe('FORBIDDEN');
    expect(asked).not.toHaveBeenCalled();
  });

  it('refuses when Jira answers for a different account than the session', async () => {
    const w = world();
    w.f.jira.setViewer({ person: { key: 'acc-other', name: 'Other' } });
    expect(((await sessionViewer(w.d, ANA.key).catch((x: unknown) => x)) as UiError).code).toBe('FORBIDDEN');
  });
});

describe('makeResolver: one Forge function per screen, one resolver per call', () => {
  const seen: { v: Viewer; payload: Record<string, unknown> }[] = [];
  const calls: Record<string, ResolverCall> = {
    echo: async (_d, v, payload) => { seen.push({ v, payload }); return { ok: true, who: v.person.key }; },
    appFails: async () => { throw new AppError('BUSY', 'Evaluation running. Try again.'); },
    crashes: async () => { throw new Error('socket hang up at 10.0.0.1'); },
  };

  it('calls the use case with the session Viewer and returns its result', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA, isAdmin: false, projects: ['PW'] });
    const fn = makeResolver(calls, { deps: () => w.d, notReady: () => false });
    expect(await call(fn, 'echo', { x: 1 }, ANA.key)).toEqual({ ok: true, who: ANA.key });
    expect(seen.at(-1)!.v).toEqual({ person: ANA, isAdmin: false, projects: ['PW'] });
    expect(seen.at(-1)!.payload).toEqual({ x: 1 });
  });

  it('hands the call the site of the installation from the Forge backend (installContext), never a cloudId sent with the call', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA, isAdmin: false, projects: ['PW'] });
    const sites: (string | null)[] = [];
    const fn = makeResolver({ where: async (_d, _v, _p, s) => { sites.push(s.cloudId); return null; } }, { deps: () => w.d, notReady: () => false });
    await call(fn, 'where', {}, ANA.key, { site: 'site-demo', contextCloudId: 'site-other' });
    await call(fn, 'where', { cloudId: 'site-demo' }, ANA.key, { contextCloudId: 'site-demo' });
    expect(sites).toEqual(['site-demo', null]);
  });

  it('siteOf reads the cloudId out of an installContext ARI, and nothing else', () => {
    expect(siteOf('ari:cloud:jira::site/0f3b6a1e-1111-2222-3333-444455556666')).toBe('0f3b6a1e-1111-2222-3333-444455556666');
    for (const bad of [undefined, null, '', 'site-demo', 'ari:cloud:jira::site/', 'ari:cloud:jira::site/a/b', 42]) expect(siteOf(bad)).toBeNull();
  });

  it('ignores a viewer sent by the browser: who you are comes from the session', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA, isAdmin: false, projects: ['PW'] });
    const fn = makeResolver(calls, { deps: () => w.d, notReady: () => false });
    await call(fn, 'echo', { viewer: { person: { key: 'acc-ada' }, isAdmin: true, projects: ['PW', 'SEC'] } }, ANA.key);
    expect(seen.at(-1)!.v.isAdmin).toBe(false);
    expect(seen.at(-1)!.v.projects).toEqual(['PW']);
  });

  it('rejects with the code in front of the message', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA });
    const fn = makeResolver(calls, { deps: () => w.d, notReady: () => false });
    expect(await rejection(call(fn, 'appFails', {}, ANA.key))).toBe('BUSY: Evaluation running. Try again.');
    expect(await rejection(call(fn, 'echo', {}, undefined))).toBe("FORBIDDEN: You don't have permission to do this.");
  });

  it('never sends a raw error to the screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = world();
    w.f.jira.setViewer({ person: ANA });
    const fn = makeResolver(calls, { deps: () => w.d, notReady: () => false });
    expect(await rejection(call(fn, 'crashes', {}, ANA.key))).toBe('INTERNAL: Something went wrong. Try again.');
  });

  it('answers SETTING_UP when the database is not ready, even while building the Viewer', async () => {
    const w = world();
    const notReady = (e: unknown) => e instanceof Error && e.message === 'no tables';
    w.f.jira.viewer = async () => { throw new Error('no tables'); };
    const fn = makeResolver(calls, { deps: () => w.d, notReady });
    expect(await rejection(call(fn, 'echo', {}, ANA.key))).toBe('SETTING_UP: Setting up. Try again in a minute.');
  });

  it('builds the deps inside the call, so a broken adapter becomes a clean error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fn = makeResolver(calls, { deps: () => { throw new Error('adapter not wired'); }, notReady: () => false });
    expect(await rejection(call(fn, 'echo', {}, ANA.key))).toBe('INTERNAL: Something went wrong. Try again.');
  });

  it('treats a missing or non-object payload as an empty one', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA });
    const fn = makeResolver(calls, { deps: () => w.d, notReady: () => false });
    await call(fn, 'echo', undefined, ANA.key);
    expect(seen.at(-1)!.payload).toEqual({});
    await call(fn, 'echo', 'not an object', ANA.key);
    expect(seen.at(-1)!.payload).toEqual({});
  });

  it('hands a list payload (saveRates sends Rate[]) to the use case as { items }', async () => {
    const w = world();
    w.f.jira.setViewer({ person: ANA });
    const fn = makeResolver(calls, { deps: () => w.d, notReady: () => false });
    await call(fn, 'echo', [{ person: 'acc-ben' }], ANA.key);
    expect(seen.at(-1)!.payload).toEqual({ items: [{ person: 'acc-ben' }] });
  });
});

describe('payload helpers', () => {
  it('pick keeps only the named fields that were sent', () => {
    expect(pick({ epic: 'PW-1', reason: 'r', viewer: { isAdmin: true } }, ['epic', 'reason', 'name'])).toEqual({ epic: 'PW-1', reason: 'r' });
  });

  it('text accepts a non-empty string up to a length, otherwise BAD_INPUT', () => {
    expect(text({ k: 'PW-1' }, 'k', 20)).toBe('PW-1');
    for (const bad of [{}, { k: '' }, { k: 3 }, { k: 'x'.repeat(21) }]) {
      const e = (() => { try { text(bad, 'k', 20); return null; } catch (x) { return x; } })();
      expect((e as UiError).code).toBe('BAD_INPUT');
    }
  });
});
