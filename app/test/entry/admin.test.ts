import { describe, expect, it, vi } from 'vitest';
import type { AdminView, Viewer } from '../../src/core/types';
import { ADMIN_RESOLVERS } from '../../src/entry/resolvers/admin';
import { DIAG_OPS, diagResolvers, diagnosticsEnabledFor, type DiagOps } from '../../src/entry/resolvers/diag';
import { makeResolver } from '../../src/entry/resolvers/kit';
import { ADA, ANA, BEN, T26, hoursRow, world, type World } from '../app/world';
import { call, codeOf, edgeFor } from './support';

const ADMIN: Viewer = { person: ADA, isAdmin: true, projects: ['PW'] };
const USER: Viewer = { person: ANA, isAdmin: false, projects: ['PW'] };

/** site: the cloudId of the installation the session calls from */
function as(w: World, v: Viewer, calls = ADMIN_RESOLVERS, site = 'site-demo') {
  const fn = makeResolver(calls, edgeFor(w, v));
  return (name: string, payload: unknown) => call(fn, name, payload, v.person.key, { site });
}

describe('admin resolvers (jira:adminPage): settings and rates', () => {
  it('serves exactly getAdminView, saveSettings and saveRates', () => {
    expect(Object.keys(ADMIN_RESOLVERS).sort()).toEqual(['getAdminView', 'saveRates', 'saveSettings']);
  });

  it('row "settings": only a Jira admin, whatever the browser says', async () => {
    const w = world();
    expect(await codeOf(as(w, USER)('getAdminView', { isAdmin: true }))).toBe('FORBIDDEN');
    expect(await codeOf(as(w, USER)('saveSettings', { entityName: 'Acme' }))).toBe('FORBIDDEN');
    expect(await codeOf(as(w, USER)('saveRates', []))).toBe('FORBIDDEN');
    expect((await w.f.store.getSettings()).entityName).toBe('');
  });

  it('getAdminView {} returns the settings for an admin', async () => {
    const w = world();
    await w.settings({ entityName: 'Acme Corp' });
    expect((await as(w, ADMIN)('getAdminView', {}) as AdminView).settings.entityName).toBe('Acme Corp');
  });

  it('saveSettings Partial<Settings> saves only settings fields', async () => {
    const w = world();
    expect(await as(w, ADMIN)('saveSettings', { entityName: 'Acme Corp', activeProjects: ['PW'], financeAccountIds: ['acc-fin'], isAdmin: true })).toEqual({ ok: true });
    const s = await w.f.store.getSettings();
    expect(s).toEqual(expect.objectContaining({ entityName: 'Acme Corp', activeProjects: ['PW'], financeAccountIds: ['acc-fin'] }));
    expect(s).not.toHaveProperty('isAdmin');
  });

  it('saveRates Rate[] saves the rate of someone with hours this year', async () => {
    const w = world({ now: '2026-06-01T10:00:00.000Z' });
    await w.settings({ fiscalYear: 2026 });
    await w.comp('PW-1500');
    await w.hours('PW-1500', [hoursRow('PW-1500', 'PW-1502', BEN, 10, T26)]);
    const rates = [{ person: BEN.key, name: 'ignored', hourlyCostCents: 12_000, rateClass: 'research' }];
    expect(await as(w, ADMIN)('saveRates', rates)).toEqual({ ok: true });
    expect(await w.f.store.listRates()).toEqual([{ person: BEN.key, name: BEN.name, hourlyCostCents: 12_000, rateClass: 'research' }]);
    expect(await codeOf(as(w, ADMIN)('saveRates', { not: 'a list' }))).toBe('BAD_INPUT');
  });
});

describe('diag resolvers (admin page, only with UL_DIAGNOSTICS=1)', () => {
  function fakeOps() {
    const ops: DiagOps = {
      getDiagnostics: vi.fn(async () => ({ models: { primary: 'm', fallback: null }, paused: false, usage: { evalToday: 0, evalTotal: 0, diagTotal: 0, inputTokens: 0, outputTokens: 0 }, lastError: null, lastRegression: null })),
      startRegression: vi.fn(async () => ({ jobId: 7 })),
      getRegression: vi.fn(async () => ({ model: 'm', prompt: 'v2' as const, suite: 'frozen' as const, runs: [], sample: { hits: 0, of: 0 }, adversarial: { hits: 0, of: 0 }, inputTokens: 0, outputTokens: 0, done: false, startedAt: '2026-12-08T00:00:00.000Z', planned: 0, completed: 0, error: null, items: [] })),
      runStoreSelfTest: vi.fn(async () => [{ name: 'appendLedger', ok: true }]),
    };
    return ops;
  }

  it('serves exactly the four diagnostic calls', () => {
    expect(Object.keys(diagResolvers({ enabled: () => true })).sort()).toEqual(['getDiagnostics', 'getRegression', 'startRegression', 'storeSelfTest']);
  });

  it('is on only with UL_DIAGNOSTICS exactly 1 and UL_DIAGNOSTICS_SITE equal to the cloudId of the installation', () => {
    const on = { UL_DIAGNOSTICS: '1', UL_DIAGNOSTICS_SITE: 'site-demo' };
    expect(diagnosticsEnabledFor('site-demo', on)).toBe(true);
    expect(diagnosticsEnabledFor('site-other', on)).toBe(false);
    expect(diagnosticsEnabledFor(null, on)).toBe(false);
    expect(diagnosticsEnabledFor('site-demo', { UL_DIAGNOSTICS: '1' })).toBe(false);
    expect(diagnosticsEnabledFor('', { UL_DIAGNOSTICS: '1', UL_DIAGNOSTICS_SITE: '' })).toBe(false);
    for (const value of [undefined, '', '0', 'true', ' 1']) {
      expect(diagnosticsEnabledFor('site-demo', { UL_DIAGNOSTICS: value, UL_DIAGNOSTICS_SITE: 'site-demo' })).toBe(false);
    }
  });

  it('an admin of another site that installed the same environment gets FORBIDDEN on all four, storeSelfTest included', async () => {
    const w = world();
    const ops = fakeOps();
    const gate = diagResolvers({ enabled: (site) => site === 'site-demo', ops });
    for (const name of ['getDiagnostics', 'startRegression', 'getRegression', 'storeSelfTest']) {
      expect(await codeOf(as(w, ADMIN, gate, 'site-other')(name, { jobId: 7, model: 'm', runs: 1, prompt: 'v2', suite: 'frozen' }))).toBe('FORBIDDEN');
    }
    for (const f of Object.values(ops)) expect(f).not.toHaveBeenCalled();
    expect(await as(w, ADMIN, gate, 'site-demo')('storeSelfTest', {})).toEqual([{ name: 'appendLedger', ok: true }]);
  });

  it('when off, even an admin gets FORBIDDEN and nothing runs', async () => {
    const w = world();
    const ops = fakeOps();
    const ask = as(w, ADMIN, diagResolvers({ enabled: () => false, ops }));
    for (const name of ['getDiagnostics', 'startRegression', 'getRegression', 'storeSelfTest']) expect(await codeOf(ask(name, { jobId: 7 }))).toBe('FORBIDDEN');
    expect(ops.runStoreSelfTest).not.toHaveBeenCalled();
    expect(ops.startRegression).not.toHaveBeenCalled();
  });

  it('row "diagnostics": when on, someone who is not a Jira admin gets FORBIDDEN', async () => {
    const w = world();
    const ops = fakeOps();
    expect(await codeOf(as(w, USER, diagResolvers({ enabled: () => true, ops }))('storeSelfTest', {}))).toBe('FORBIDDEN');
    expect(ops.runStoreSelfTest).not.toHaveBeenCalled();
  });

  it('when on, passes the documented arguments and returns what the use case returns', async () => {
    const w = world();
    const ops = fakeOps();
    const ask = as(w, ADMIN, diagResolvers({ enabled: () => true, ops }));
    expect(await ask('startRegression', { model: 'claude-haiku-5-5', runs: 3, prompt: 'v2', suite: 'all', isAdmin: true })).toEqual({ jobId: 7 });
    expect(ops.startRegression).toHaveBeenCalledWith(expect.anything(), ADMIN, { model: 'claude-haiku-5-5', runs: 3, prompt: 'v2', suite: 'all' });
    await ask('getRegression', { jobId: 7 });
    expect(ops.getRegression).toHaveBeenCalledWith(expect.anything(), ADMIN, 7);
    await ask('getDiagnostics', {});
    expect(ops.getDiagnostics).toHaveBeenCalledWith(expect.anything(), ADMIN);
    expect(await ask('storeSelfTest', {})).toEqual([{ name: 'appendLedger', ok: true }]);
  });

  it('hands the diagnostics use cases their DiagDeps (diagnosticsEnabled from the variable) and the self-test the store with a deadline under the 25 s of a resolver', async () => {
    const w = world();
    const ops = fakeOps();
    const ask = as(w, ADMIN, diagResolvers({ enabled: () => true, ops }));
    await ask('getDiagnostics', {});
    await ask('startRegression', { model: 'm', runs: 1, prompt: 'v2', suite: 'frozen' });
    await ask('getRegression', { jobId: 7 });
    for (const f of [ops.getDiagnostics, ops.startRegression, ops.getRegression]) {
      const d = vi.mocked(f).mock.calls[0]![0];
      expect(d.diagnosticsEnabled).toBe(true);
      expect(d.store).toBe(w.d.store);
      expect(d.llm).toBe(w.d.llm);
    }
    await ask('storeSelfTest', {});
    const [store, checks, o] = vi.mocked(ops.runStoreSelfTest).mock.calls[0]!;
    expect(store).toBe(w.d.store);
    expect(checks).toBeUndefined();
    expect(o?.deadlineMs).toBeGreaterThan(0);
    expect(o?.deadlineMs).toBeLessThanOrEqual(20_000);
    expect(o?.concurrency).toBe(4);
  });

  it('getRegression without a numeric jobId is BAD_INPUT', async () => {
    const w = world();
    expect(await codeOf(as(w, ADMIN, diagResolvers({ enabled: () => true, ops: fakeOps() }))('getRegression', { jobId: '7' }))).toBe('BAD_INPUT');
  });

  it('the default operations are the real diagnostics operations', () => {
    expect(Object.keys(DIAG_OPS).sort()).toEqual(['getDiagnostics', 'getRegression', 'runStoreSelfTest', 'startRegression']);
  });
});
