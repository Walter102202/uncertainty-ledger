import { describe, expect, it } from 'vitest';
import { storeChecks } from '../../src/selftest/storeChecks';
import { FakeStore, USAGE_CAPS } from './store';
import { GENESIS, contentHash, rowHash } from './ledgerHash';
import * as chain from '../../src/core/ledger/chain';
import type { LedgerInput, LinkedItem } from '../../src/core/types';

const ana = { key: 'acc-ana', name: 'Ana' };
const input = (over: Partial<LedgerInput> = {}): LedgerInput => ({
  epic: 'PW-1', issue: 'PW-2', kind: 'answer', text: 'hello', author: ana, jiraDate: '2026-02-01T00:00:00.000Z', sourceId: 'comment:1@2026-02-01T00:00:00.000Z', supersedes: null, ...over,
});

describe('storeChecks against the in-memory store', () => {
  it('has at least 15 checks, each with its own name', () => {
    expect(storeChecks.length).toBeGreaterThanOrEqual(15);
    expect(new Set(storeChecks.map((c) => c.name)).size).toBe(storeChecks.length);
  });

  for (const c of storeChecks) {
    it(c.name, async () => {
      await c.run(new FakeStore());
    });
  }

  it('all checks pass in sequence on one store, as the selftest resolver runs them', async () => {
    const store = new FakeStore();
    for (const c of storeChecks) await c.run(store);
  });
});

describe('FakeStore: ledger hashes use the formulas of src/core/ledger/chain.ts', () => {
  it('contentHash of the vague sentence', () => {
    expect(contentHash("tried a few things, the obvious ones didn't help much")).toBe('52302a09070e94b6da2a9717e2f60e2116656f4764eadd8739fe233039e4487c');
  });

  it('gives the same hashes as src/core/ledger/chain.ts', async () => {
    const s = new FakeStore();
    const r = await s.appendLedger(input(), '2026-02-02T00:00:00.000Z');
    expect(rowHash(GENESIS, r)).toBe(chain.rowHash(chain.GENESIS, r));
    expect(contentHash('x')).toBe(chain.contentHash('x'));
  });

  it('rows of the fake pass verifyChain, also after concurrent appends and edits', async () => {
    const s = new FakeStore();
    const a = await s.appendLedger(input(), '2026-02-02T00:00:00.000Z');
    await Promise.all([s.appendLedger(input({ sourceId: 'q:1', kind: 'quote' }), '2026-02-03T00:00:00.000Z'), s.appendLedger(input({ sourceId: 'q:2', kind: 'quote' }), '2026-02-03T00:00:00.000Z')]);
    await s.appendLedger(input({ text: 'edited', sourceId: 'comment:1@2026-02-04T00:00:00.000Z', supersedes: a.id }), '2026-02-04T00:00:00.000Z');
    const rows = await s.findLedger({ epic: 'PW-1' });
    const heads = await s.heads();
    expect(chain.verifyChain(rows, [heads['PW-1']!])).toEqual({ ok: true });
  });

  it('appendLedger stores contentHash and rowHash computed with those formulas', async () => {
    const s = new FakeStore();
    const r1 = await s.appendLedger(input(), '2026-02-02T00:00:00.000Z');
    const r2 = await s.appendLedger(input({ text: 'second', sourceId: 'comment:2@x', supersedes: r1.id }), '2026-02-03T00:00:00.000Z');
    expect(r1.prevHash).toBe(GENESIS);
    expect(r1.contentHash).toBe(contentHash('hello'));
    expect(r1.rowHash).toBe(rowHash(GENESIS, r1));
    expect(r2.rowHash).toBe(rowHash(r1.rowHash, r2));
  });
});

describe('FakeStore: usage caps', () => {
  it('eval: 30 per day and 100 in total', async () => {
    const s = new FakeStore();
    expect(USAGE_CAPS.eval).toEqual({ perDay: 30, total: 100 });
    for (let i = 0; i < 30; i++) expect(await s.reserveUsage('2026-03-01', 'eval')).toBe('ok');
    expect(await s.reserveUsage('2026-03-01', 'eval')).toBe('day');
    for (let d = 2; d <= 4; d++) for (let i = 0; i < 30; i++) await s.reserveUsage(`2026-03-0${d}`, 'eval');
    expect(await s.usageSummary('2026-03-04')).toMatchObject({ evalToday: 10, evalTotal: 100 });
    expect(await s.reserveUsage('2026-03-05', 'eval')).toBe('total');
  });

  it('diag: 300 per day and 900 in total, apart from eval', async () => {
    const s = new FakeStore();
    expect(USAGE_CAPS.diag).toEqual({ perDay: 300, total: 900 });
    for (let i = 0; i < 300; i++) await s.reserveUsage('2026-03-01', 'diag');
    expect(await s.reserveUsage('2026-03-01', 'diag')).toBe('day');
    expect(await s.usageSummary('2026-03-01')).toMatchObject({ evalToday: 0, evalTotal: 0, diagTotal: 300 });
  });

  it('when both caps are reached, total wins', async () => {
    const s = new FakeStore();
    s.state.usage.set('2026-03-01|selftest', 3);
    s.state.usage.set('2026-02-01|selftest', 2);
    expect(await s.reserveUsage('2026-03-01', 'selftest')).toBe('total');
  });

  it('addTokens adds up over all days', async () => {
    const s = new FakeStore();
    await s.addTokens('2026-03-01', 100, 10);
    await s.addTokens('2026-03-02', 50, 5);
    expect(await s.usageSummary('2026-03-02')).toMatchObject({ inputTokens: 150, outputTokens: 15 });
  });
});

describe('FakeStore: links', () => {
  const pr = (issue: string, id: string, state = 'OPEN'): LinkedItem => ({ issue, kind: 'pull_request', id, title: `PR ${id}`, state, detail: null, url: null, author: null, date: null });

  it('getLinks(epic) gives the links saved under that epic, in the order they arrived', async () => {
    const s = new FakeStore();
    await s.upsertLinks('PW-1', 'PW-2', [pr('PW-2', 'a')]);
    await s.upsertLinks('XX-1', 'XX-9', [pr('XX-9', 'z')]);
    await s.upsertLinks('PW-1', 'PW-3', [pr('PW-3', 'b')]);
    expect(await s.getLinks('PW-1')).toEqual([pr('PW-2', 'a'), pr('PW-3', 'b')]);
    expect(await s.getLinks('XX-1')).toEqual([pr('XX-9', 'z')]);
  });

  it('upsertLinks updates the fields of a known link', async () => {
    const s = new FakeStore();
    await s.upsertLinks('PW-1', 'PW-2', [pr('PW-2', 'a')]);
    await s.upsertLinks('PW-1', 'PW-2', [pr('PW-2', 'a', 'DECLINED')]);
    expect(await s.getLinks('PW-1')).toEqual([pr('PW-2', 'a', 'DECLINED')]);
  });
});

describe('FakeStore: isolation and settings', () => {
  it('returns copies: changing a returned object does not change the store', async () => {
    const s = new FakeStore();
    await s.markQueued('PW-1', '2026-02-02T00:00:00.000Z');
    const c = (await s.getComponent('PW-1'))!;
    c.name = 'changed outside';
    expect((await s.getComponent('PW-1'))!.name).toBe('PW-1');
  });

  it('settings start empty and saveSettings merges a patch', async () => {
    const s = new FakeStore();
    expect(await s.getSettings()).toEqual({ fiscalYear: null, entityName: '', ein: '', businessCode: '', activeProjects: [], financeAccountIds: [] });
    await s.saveSettings({ fiscalYear: 2026, activeProjects: ['PW'] });
    await s.saveSettings({ entityName: 'Parcelwise Inc.' });
    expect(await s.getSettings()).toMatchObject({ fiscalYear: 2026, activeProjects: ['PW'], entityName: 'Parcelwise Inc.' });
  });

  it('upsertRates replaces by person and listRates keeps them sorted by person', async () => {
    const s = new FakeStore();
    await s.upsertRates([{ person: 'b', name: 'B', hourlyCostCents: 100, rateClass: 'research' }, { person: 'a', name: 'A', hourlyCostCents: 200, rateClass: 'support' }]);
    await s.upsertRates([{ person: 'b', name: 'B', hourlyCostCents: 150, rateClass: 'supervision' }]);
    expect(await s.listRates()).toEqual([
      { person: 'a', name: 'A', hourlyCostCents: 200, rateClass: 'support' },
      { person: 'b', name: 'B', hourlyCostCents: 150, rateClass: 'supervision' },
    ]);
  });

  it('hours of an epic without a component are not listed in any mode', async () => {
    const s = new FakeStore();
    await s.replaceHours('PW-1', [{ epic: 'PW-1', issue: 'PW-2', worklogId: 'w', person: ana, started: '2026-05-01T00:00:00.000Z', seconds: 60 }]);
    expect(await s.listHours(2026, 'real')).toEqual([]);
    expect(await s.listHours(2026, 'sample')).toEqual([]);
  });
});
