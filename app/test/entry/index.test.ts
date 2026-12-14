import { afterEach, describe, expect, it, vi } from 'vitest';

// @forge/llm looks for the Forge runtime when imported (src/adapters/forge/llm.ts imports it): outside Forge it is mocked
vi.mock('@forge/llm', () => ({ chat: vi.fn(), list: vi.fn() }));
// The real runMigrations retries for 60 s outside Forge: here it fails at once, to test only that the entry does not throw
vi.mock('../../src/adapters/forge/migrations', () => ({ runMigrations: vi.fn(async () => { throw new Error('Forge runtime not found.'); }) }));
import * as entry from '../../src/entry/index';
import { ADMIN_RESOLVERS } from '../../src/entry/resolvers/admin';
import { PAGE_RESOLVERS } from '../../src/entry/resolvers/page';
import { PANEL_RESOLVERS } from '../../src/entry/resolvers/panel';
import { call, rejection } from './support';
import { isMissingTable } from '../../src/adapters/forge/sqlErrors';
import { ADA, world } from '../app/world';

afterEach(() => { vi.restoreAllMocks(); });

describe('src/entry/index.ts: the only file the manifest names', () => {
  it('exports one handler per function of the manifest', () => {
    for (const name of ['panel', 'page', 'admin', 'issueStatus', 'queueConsumer', 'jiraEvents', 'appLifecycle', 'hourly', 'proofStatusAction', 'openQuestionsAction'] as const) {
      expect(typeof entry[name]).toBe('function');
    }
  });

  it('a database without tables (migrations still running) answers SETTING_UP: the edge uses the detector of the SQL adapter', () => {
    expect(entry.EDGE.notReady).toBe(isMissingTable);
  });

  it('the admin function opens diagnostics only to the site named in UL_DIAGNOSTICS_SITE', async () => {
    vi.stubEnv('UL_DIAGNOSTICS', '1');
    vi.stubEnv('UL_DIAGNOSTICS_SITE', 'site-demo');
    try {
      const w = world();
      const admin = { person: ADA, isAdmin: true, projects: ['PW'] };
      const getDiagnostics = entry.RESOLVERS_BY_FUNCTION.admin.getDiagnostics!;
      await expect(getDiagnostics(w.d, admin, {}, { cloudId: 'site-other' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(getDiagnostics(w.d, admin, {}, { cloudId: null })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(getDiagnostics(w.d, admin, {}, { cloudId: 'site-demo' })).resolves.toMatchObject({ paused: expect.any(Boolean) });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('each screen function serves the resolvers of its screen; the admin page adds diagnostics', () => {
    expect(Object.keys(entry.RESOLVERS_BY_FUNCTION).sort()).toEqual(['admin', 'page', 'panel']);
    expect(Object.keys(entry.RESOLVERS_BY_FUNCTION.panel)).toEqual(Object.keys(PANEL_RESOLVERS));
    expect(Object.keys(entry.RESOLVERS_BY_FUNCTION.page)).toEqual(Object.keys(PAGE_RESOLVERS));
    expect(Object.keys(entry.RESOLVERS_BY_FUNCTION.admin).sort()).toEqual(
      [...Object.keys(ADMIN_RESOLVERS), 'getDiagnostics', 'getRegression', 'startRegression', 'storeSelfTest'].sort(),
    );
  });

  it('a screen function rejects a resolver of another screen', async () => {
    expect(await rejection(call(entry.panel, 'saveSettings', {}, 'acc-ana'))).toContain("Resolver has no definition for 'saveSettings'");
  });

  it('outside Forge (or before the adapters are joined) a resolver fails with a clean code, never raw', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await rejection(call(entry.page, 'getLedgerView', {}, 'acc-ana'))).toBe('INTERNAL: Something went wrong. Try again.');
  });

  it('the consumer and the triggers never throw, whatever they receive', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(entry.queueConsumer({ body: { t: 'migrate' } })).resolves.toBeUndefined();
    await expect(entry.queueConsumer({ body: { t: 'sweep' } })).resolves.toBeUndefined();
    await expect(entry.queueConsumer(undefined)).resolves.toBeUndefined();
    await expect(entry.jiraEvents({ eventType: 'avi:jira:commented:issue', issue: { key: 'PW-1' }, comment: { id: '1' } })).resolves.toBeUndefined();
    await expect(entry.jiraEvents(undefined)).resolves.toBeUndefined();
    await expect(entry.appLifecycle({ eventType: 'avi:forge:installed:app' })).resolves.toBeUndefined();
    await expect(entry.hourly()).resolves.toBeUndefined();
    await expect(entry.issueStatus({ extension: { issue: { key: 'PW-1' } } }, { principal: { accountId: 'acc-ana' } })).resolves.toEqual({});
  });
});
