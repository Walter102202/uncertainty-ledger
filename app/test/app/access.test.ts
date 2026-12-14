import { describe, expect, it } from 'vitest';
import {
  AppError,
  canSeeAmounts,
  canSeeProject,
  freezeCheck,
  inScope,
  requireAdmin,
  requireAmounts,
  requireFreeze,
  requireProject,
  visibleOnly,
} from '../../src/app/access';
import type { Component, Settings, Viewer } from '../../src/core/types';

const settings = (over: Partial<Settings> = {}): Settings => ({
  fiscalYear: null, entityName: '', ein: '', businessCode: '', activeProjects: [], financeAccountIds: [], ...over,
});
const viewer = (over: Partial<Viewer> = {}): Viewer => ({
  person: { key: 'acc-ana', name: 'Ana' }, isAdmin: false, projects: [], ...over,
});
const comp = (epic: string, projectKey: string, isSample = false): Component => ({
  epic, projectKey, name: epic, isSample, type49d: 'All Others', software49e: null,
  verdict: null, latest: null, inputHash: null, truncated: false,
  claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
  state: 'idle', lastError: null,
});

const codeOf = (fn: () => unknown): string | null => {
  try { fn(); return null; } catch (e) { return e instanceof AppError ? e.code : 'not an AppError'; }
};

describe('who can see amounts', () => {
  it('a Jira admin can', () => {
    expect(canSeeAmounts(viewer({ isAdmin: true }), settings())).toBe(true);
  });
  it('a person on the finance list can', () => {
    expect(canSeeAmounts(viewer(), settings({ financeAccountIds: ['acc-ana'] }))).toBe(true);
  });
  it('anyone else cannot, and requireAmounts throws FORBIDDEN', () => {
    expect(canSeeAmounts(viewer(), settings({ financeAccountIds: ['acc-luis'] }))).toBe(false);
    expect(codeOf(() => requireAmounts(viewer(), settings()))).toBe('FORBIDDEN');
  });
});

describe('admin-only operations', () => {
  it('a non-admin gets FORBIDDEN, even on the finance list', () => {
    expect(codeOf(() => requireAdmin(viewer()))).toBe('FORBIDDEN');
  });
  it('an admin passes', () => {
    expect(codeOf(() => requireAdmin(viewer({ isAdmin: true })))).toBeNull();
  });
});

describe('projects the viewer can see', () => {
  it('visibleOnly keeps only the projects in viewer.projects', () => {
    const v = viewer({ projects: ['PW'] });
    expect(visibleOnly(v, [comp('PW-1', 'PW'), comp('SEC-1', 'SEC')]).map((c) => c.epic)).toEqual(['PW-1']);
  });
  it('being admin does not widen what a person sees', () => {
    const v = viewer({ isAdmin: true, projects: ['PW'] });
    expect(canSeeProject(v, 'SEC')).toBe(false);
    expect(codeOf(() => requireProject(v, 'SEC'))).toBe('FORBIDDEN');
    expect(codeOf(() => requireProject(v, 'PW'))).toBeNull();
  });
});

describe('freezing and exporting', () => {
  const finance = settings({ financeAccountIds: ['acc-ana'] });

  it('finance who sees every project in the table can freeze', () => {
    expect(freezeCheck(viewer({ projects: ['PW', 'OPS'] }), finance, ['PW', 'OPS', 'PW'])).toEqual({ ok: true, note: null });
  });
  it('finance missing one project cannot, with the admin hint', () => {
    expect(freezeCheck(viewer({ projects: ['PW'] }), finance, ['PW', 'OPS'])).toEqual({
      ok: false, note: "You can't see every project in this table. Ask a Jira admin to freeze it.",
    });
    expect(codeOf(() => requireFreeze(viewer({ projects: ['PW'] }), finance, ['PW', 'OPS']))).toBe('FORBIDDEN');
  });
  it('a person outside finance cannot, even seeing every project', () => {
    const r = freezeCheck(viewer({ projects: ['PW'] }), settings(), ['PW']);
    expect(r.ok).toBe(false);
    expect(r.note).toBe('Only Jira admins and the finance team can freeze and export the table.');
  });
  it('an admin who cannot see a project in the table cannot freeze', () => {
    expect(freezeCheck(viewer({ isAdmin: true, projects: [] }), settings(), ['PW']).ok).toBe(false);
  });
});

describe('what enters a mode', () => {
  const s = settings({ activeProjects: ['PW'] });
  it('real mode takes real epics of activated projects only', () => {
    expect(inScope(comp('PW-1', 'PW'), s, 'real')).toBe(true);
    expect(inScope(comp('OPS-1', 'OPS'), s, 'real')).toBe(false);
    expect(inScope(comp('PW-9', 'PW', true), s, 'real')).toBe(false);
  });
  it('sample mode takes sample epics, active project or not', () => {
    expect(inScope(comp('SBX-1', 'SBX', true), s, 'sample')).toBe(true);
    expect(inScope(comp('PW-1', 'PW'), s, 'sample')).toBe(false);
  });
});
