import { describe, expect, it } from 'vitest';
import type { LedgerView, SectionGView, Viewer } from '../../src/core/types';
import { makeResolver } from '../../src/entry/resolvers/kit';
import { PAGE_RESOLVERS } from '../../src/entry/resolvers/page';
import { ADA, ANA, BEN, FIN, moneyWorld, rate, world, type World } from '../app/world';
import { call, codeOf, edgeFor } from './support';

const FY = { mode: 'real' as const, fiscalYear: 2026 };
const TECH_LEAD: Viewer = { person: ANA, isAdmin: false, projects: ['PW'] };
const FINANCE: Viewer = { person: FIN, isAdmin: false, projects: ['PW', 'SEC'] };
const ADMIN: Viewer = { person: ADA, isAdmin: true, projects: ['PW', 'SEC'] };

function as(w: World, v: Viewer) {
  const fn = makeResolver(PAGE_RESOLVERS, edgeFor(w, v));
  return (name: string, payload: unknown) => call(fn, name, payload, v.person.key);
}

describe('page resolvers (jira:globalPage: Ledger and Section G, sample loading)', () => {
  it('serves exactly the calls of the global page', () => {
    expect(Object.keys(PAGE_RESOLVERS).sort()).toEqual([
      'confirmComponent', 'exportCsv', 'freezeYear', 'getBreakdown', 'getJob', 'getLedgerView', 'getSectionGView',
      'listProjects', 'refreshHours', 'startSeed', 'withdrawComponent',
    ]);
  });

  it('row "Ledger": getLedgerView { mode } shows only the Jira projects the session can see', async () => {
    const w = await moneyWorld();
    const view = await as(w, TECH_LEAD)('getLedgerView', { mode: 'real' }) as LedgerView;
    expect(view.components.map((c) => c.epic).sort()).toEqual(['PW-1500', 'PW-1600', 'PW-1700', 'PW-1800']);
    expect(await codeOf(as(w, TECH_LEAD)('getLedgerView', { mode: 'nope' }))).toBe('BAD_INPUT');
  });

  it('row "amounts": getSectionGView { mode, fiscalYear } hides dollars outside finance and shows them to finance', async () => {
    const w = await moneyWorld();
    const lead = await as(w, TECH_LEAD)('getSectionGView', FY) as SectionGView;
    expect(lead.canSeeAmounts).toBe(false);
    expect(lead.table.total.totalCents).toBeNull();
    const fin = await as(w, FINANCE)('getSectionGView', FY) as SectionGView;
    expect(fin.canSeeAmounts).toBe(true);
    expect(fin.table.total.totalCents).toBeGreaterThan(0);
  });

  it('row "confirm": confirmComponent { epic, inputHash, name } is signed by the session person; a hidden project is FORBIDDEN', async () => {
    const w = await moneyWorld();
    expect(await as(w, TECH_LEAD)('confirmComponent', { epic: 'PW-1700', inputHash: 'h7', name: 'Route planner', confirmedBy: { key: 'acc-ada' } })).toEqual({ ok: true });
    const c = await w.f.store.getComponent('PW-1700');
    expect(c?.confirmedBy).toEqual(ANA);
    expect(c?.name).toBe('Route planner');
    expect(await codeOf(as(w, TECH_LEAD)('confirmComponent', { epic: 'SEC-1', inputHash: 's1' }))).toBe('FORBIDDEN');
    expect(await codeOf(as(w, TECH_LEAD)('confirmComponent', { epic: 'PW-1700', inputHash: 'old' }))).toBe('STALE');
  });

  it('withdrawComponent { epic, reason } records the reason under the session person', async () => {
    const w = await moneyWorld();
    expect(await as(w, TECH_LEAD)('withdrawComponent', { epic: 'PW-1700', reason: 'Routine tuning' })).toEqual({ ok: true });
    const rows = await w.f.store.findLedger({ epic: 'PW-1700', kind: 'confirmation' });
    expect(rows.at(-1)).toEqual(expect.objectContaining({ author: ANA, text: 'Withdrawn from the claim: Routine tuning' }));
  });

  it('getBreakdown { epic, fiscalYear } lists the tickets; a hidden project is FORBIDDEN', async () => {
    const w = await moneyWorld();
    const b = await as(w, FINANCE)('getBreakdown', { epic: 'PW-1500', fiscalYear: 2026 }) as { epic: string; issues: { key: string }[] };
    expect(b.issues.map((i) => i.key)).toEqual(['PW-1502']);
    expect(await codeOf(as(w, TECH_LEAD)('getBreakdown', { epic: 'SEC-1', fiscalYear: 2026 }))).toBe('FORBIDDEN');
  });

  it('refreshHours { mode, fiscalYear } and getJob { jobId }: finance only', async () => {
    const w = await moneyWorld();
    expect(await codeOf(as(w, TECH_LEAD)('refreshHours', FY))).toBe('FORBIDDEN');
    const { jobId } = await as(w, FINANCE)('refreshHours', FY) as { jobId: number };
    expect(await as(w, FINANCE)('getJob', { jobId })).toEqual(expect.objectContaining({ status: expect.any(String) }));
    expect(await codeOf(as(w, TECH_LEAD)('getJob', { jobId }))).toBe('FORBIDDEN');
  });

  it('row "freeze and export": freezeYear { mode, fiscalYear, freezeSha } and exportCsv { mode, fiscalYear } are for finance or admins', async () => {
    const w = await moneyWorld();
    const shown = await as(w, FINANCE)('getSectionGView', FY) as SectionGView;
    expect(await codeOf(as(w, TECH_LEAD)('freezeYear', { ...FY, freezeSha: shown.freezeSha }))).toBe('FORBIDDEN');
    const frozen = await as(w, FINANCE)('freezeYear', { ...FY, freezeSha: shown.freezeSha }) as { id: number; sha256: string };
    expect(frozen.sha256).toBe(shown.freezeSha);
    expect(await codeOf(as(w, FINANCE)('freezeYear', { ...FY, freezeSha: 'stale' }))).toBe('TABLE_CHANGED');
    expect(await codeOf(as(w, TECH_LEAD)('exportCsv', FY))).toBe('FORBIDDEN');
    const file = await as(w, ADMIN)('exportCsv', FY) as { filename: string; csv: string };
    expect(file.filename).toBe('section-g-FY2026.csv');
    expect(file.csv.length).toBeGreaterThan(0);
  });

  it('row "load sample": listProjects {} and startSeed { projectKey } are for Jira admins', async () => {
    const w = world({ now: '2026-12-08T12:00:00.000Z' });
    await w.rates([rate(BEN, 100)]);
    w.f.jira.projects = [{ key: 'SBX', name: 'Sandbox', hasEpicType: true }, { key: 'SVC', name: 'Service desk', hasEpicType: false }];
    const admin = { person: ADA, isAdmin: true, projects: ['SBX', 'SVC'] };
    const user = { person: ANA, isAdmin: false, projects: ['SBX', 'SVC'] };
    expect(await codeOf(as(w, user)('listProjects', {}))).toBe('FORBIDDEN');
    expect(await as(w, admin)('listProjects', {})).toEqual(w.f.jira.projects);
    expect(await codeOf(as(w, user)('startSeed', { projectKey: 'SBX' }))).toBe('FORBIDDEN');
    expect(await codeOf(as(w, admin)('startSeed', { projectKey: 'SVC' }))).toBe('NO_EPIC_TYPE');
    const { jobId } = await as(w, admin)('startSeed', { projectKey: 'SBX' }) as { jobId: number };
    expect(w.f.queue.messages).toEqual([{ msg: { t: 'job', jobId, item: 0 }, delaySeconds: 0, serialKey: 'seed:SBX' }]);
  });
});
