import { describe, expect, it } from 'vitest';
import type { SectionGRow, SectionGView } from '../../src/core/types';
import {
  AMOUNTS_HIDDEN, cutIndex, freezeLabel, frozenLine, kpis, missingRatesLine, notClaimedLine, pendingLine, rowCells, rowProof, tableHead,
} from '../../src/frontend/shared/sectionGLogic';

const r = (patch: Partial<SectionGRow>): SectionGRow => ({
  epic: 'PW-1388', name: 'ETA prediction under sparse GPS', type49d: 'All Others', software49e: 'Non-IUS', infoSought: '',
  cumulativePct: 33.6, state: 'proof', claim: 'confirmed', records: 21,
  hours: 1500, researchCents: 21240000, supervisionCents: 1890000, supportCents: 960000, totalCents: 24090000, ...patch,
});

function view(canSeeAmounts: boolean): SectionGView {
  const m = (c: number) => (canSeeAmounts ? c : null);
  const rows = [
    r({ researchCents: m(21240000), supervisionCents: m(1890000), supportCents: m(960000), totalCents: m(24090000) }),
    r({ epic: 'PW-1500', name: 'Planner speed for 10k-stop days', state: 'needs_answer', claim: 'unconfirmed', records: 8, cumulativePct: 57,
      hours: 1150, researchCents: m(14820000), supervisionCents: m(1260000), supportCents: m(730000), totalCents: m(16810000) }),
    r({ epic: 'PW-1274', name: 'Offline sync', cumulativePct: 72.4, hours: 700, totalCents: m(11000000), researchCents: m(9650000), supervisionCents: m(840000), supportCents: m(510000) }),
    r({ epic: 'PW-1611', name: 'Multi-depot capacity solver', cumulativePct: 83.7, hours: 520, totalCents: m(8100000), researchCents: m(7130000), supervisionCents: m(630000), supportCents: m(340000) }),
  ];
  return {
    canSeeAmounts, canFreeze: canSeeAmounts, freezeNote: canSeeAmounts ? null : 'Only Jira admins and the finance team can freeze the table.',
    freezeSha: 'f'.repeat(64), frozen: null, pending: [],
    table: {
      fiscalYear: 2026, mode: 'sample', rows, reportedPct: 83.7, notClaimed: [], missingRates: [],
      aggregate: { hours: 760, researchCents: m(10280000), supervisionCents: m(920000), supportCents: m(500000), totalCents: m(11700000), count: 8 },
      total: { hours: 4630, researchCents: m(63120000), supervisionCents: m(5540000), supportCents: m(3040000), totalCents: m(71700000) },
      backedCents: m(54890000), waitingCents: m(16810000),
    },
  };
}

describe('kpis', () => {
  it('shows recorded wages, the share reported by component, what is backed, and what waits', () => {
    expect(kpis(view(true))).toEqual([
      { value: '$717,000', label: 'Recorded wages, FY2026', tone: 'neutral' },
      { value: '83.7%', label: 'of recorded wages reported by component (4 of 12). The IRS asks for at least 80%.', tone: 'neutral' },
      { value: '$548,900', label: 'of $717,000 backed by dated proof', tone: 'neutral' },
      { value: '$168,100', label: 'waiting on an answer in PW-1500', tone: 'waiting' },
    ]);
  });

  it('shows hours to people who cannot see amounts', () => {
    expect(kpis(view(false))).toEqual([
      { value: '4,630 hours', label: 'Recorded work, FY2026', tone: 'neutral' },
      { value: '83.7%', label: 'of recorded work reported by component (4 of 12). The IRS asks for at least 80%.', tone: 'neutral' },
      { value: '1,150 hours', label: 'waiting on an answer in PW-1500', tone: 'waiting' },
    ]);
  });

  it('says nothing waits when nothing does', () => {
    const v = view(true);
    v.table = { ...v.table, waitingCents: 0, rows: v.table.rows.map((x) => ({ ...x, state: 'proof' as const })) };
    expect(kpis(v)[3]).toEqual({ value: '$0', label: 'waiting on answers', tone: 'done' });
  });

  it('counts the projects that wait when there are several', () => {
    const v = view(true);
    v.table = { ...v.table, rows: v.table.rows.map((x) => ({ ...x, state: 'needs_answer' as const })) };
    expect(kpis(v)[3]?.label).toBe('waiting on answers in 4 projects');
  });

  // A project waiting for an answer can end up inside the aggregate row.
  const inAggregate = { epic: 'PW-1730', name: 'Route replay for driver training', kind: 'needs_answer' as const, why: 'Waiting for an answer', hours: 120, totalCents: null };

  it('adds the waiting hours of projects inside the aggregate row', () => {
    const v = { ...view(false), pending: [inAggregate] };
    expect(kpis(v)[2]).toEqual({ value: '1,270 hours', label: 'waiting on answers in 2 projects', tone: 'waiting' });
  });

  it('says hours wait even when every listed row has proof', () => {
    const v = view(false);
    v.table = { ...v.table, rows: v.table.rows.map((x) => ({ ...x, state: 'proof' as const })) };
    v.pending = [inAggregate];
    expect(kpis(v)[2]).toEqual({ value: '120 hours', label: 'waiting on an answer in PW-1730', tone: 'waiting' });
  });

  it('does not count twice a waiting project that is also a row', () => {
    const v = { ...view(false), pending: [{ ...inAggregate, epic: 'PW-1500', hours: 1150 }] };
    expect(kpis(v)[2]?.value).toBe('1,150 hours');
  });

  it('does not count projects left out for another reason', () => {
    const v = { ...view(false), pending: [{ ...inAggregate, kind: 'unconfirmed' as const, why: 'Not confirmed' }] };
    expect(kpis(v)[2]?.value).toBe('1,150 hours');
  });

  it('reads the stable kind, not the text shown on screen', () => {
    const reworded = { ...view(false), pending: [{ ...inAggregate, why: 'Waiting on the engineer' }] };
    expect(kpis(reworded)[2]?.value).toBe('1,270 hours');
    const outdated = { ...view(false), pending: [{ ...inAggregate, kind: 'outdated_confirmation' as const }] };
    expect(kpis(outdated)[2]?.value).toBe('1,150 hours');
  });

  it('names the waiting projects inside the aggregate row also next to the amount', () => {
    const v = { ...view(true), pending: [{ ...inAggregate, totalCents: 1500000 }] };
    expect(kpis(v)[3]?.label).toBe('waiting on answers in 2 projects');
  });
});

describe('the table', () => {
  it('marks the row where the running total crosses 80%', () => {
    expect(cutIndex(view(true).table)).toBe(3);
    expect(cutIndex(view(false).table)).toBe(3);
    expect(cutIndex({ ...view(true).table, rows: [], aggregate: null, reportedPct: null })).toBe(-1);
  });

  // 79.96% is rounded to 80.0 in cumulativePct; the mark uses the unrounded value.
  const twoRows = (canSee: boolean) => {
    const m = (c: number) => (canSee ? c : null);
    const t = view(canSee).table;
    return {
      ...t, aggregate: null, reportedPct: 100,
      total: { ...t.total, totalCents: m(10000) },
      rows: [r({ epic: 'A', cumulativePct: 80, totalCents: m(7996) }), r({ epic: 'B', cumulativePct: 100, totalCents: m(2004) })],
    };
  };

  it('does not mark a row at 79.96%, even though it shows as 80.0%', () => {
    expect(cutIndex(twoRows(true))).toBe(1);
  });

  it('does not mark it either for people who cannot see amounts', () => {
    expect(cutIndex(twoRows(false))).toBe(1);
  });

  it('marks a row at exactly 80%', () => {
    const t = twoRows(true);
    t.rows = [r({ epic: 'A', cumulativePct: 80, totalCents: 8000 }), r({ epic: 'B', cumulativePct: 100, totalCents: 2000 })];
    expect(cutIndex(t)).toBe(0);
  });

  it('marks nothing when there are no wages to add up', () => {
    expect(cutIndex({ ...twoRows(false), reportedPct: null })).toBe(-1);
  });

  it('has the Form 6765 columns, or hours when amounts are hidden', () => {
    expect(tableHead(true).map((c) => c.label)).toEqual([
      '49(c) Business component', '49(d) Type', '49(e) Software', '50 Direct research', '51 Supervision', '52 Support', '53 Total wages', 'Cumulative', 'Proof',
    ]);
    expect(tableHead(false).map((c) => c.label)).toEqual([
      '49(c) Business component', '49(d) Type', '49(e) Software', 'Hours', 'Cumulative', 'Proof',
    ]);
  });

  it('fills each row with the same columns as its head', () => {
    const [first] = view(true).table.rows;
    expect(rowCells(first!, true, false)).toEqual([
      'PW-1388 ETA prediction under sparse GPS', 'All Others', 'Non-IUS', '$212,400', '$18,900', '$9,600', '$240,900', '33.6%',
    ]);
    expect(rowCells(first!, false, true)).toEqual([
      'PW-1388 ETA prediction under sparse GPS', 'All Others', 'Non-IUS', '1,500 hours', '33.6% · crosses 80%',
    ]);
    expect(rowCells(r({ software49e: null }), false, false)[2]).toBe('—');
  });

  it('shows records for proof and Needs an answer for the rest', () => {
    expect(rowProof(r({}))).toEqual({ text: '21 records', appearance: 'success' });
    expect(rowProof(r({ records: 1 }))).toEqual({ text: '1 record', appearance: 'success' });
    expect(rowProof(r({ state: 'needs_answer' }))).toEqual({ text: 'Needs an answer', appearance: 'moved' });
  });
});

describe('the lines under the table', () => {
  it('lists what would be left out of a freeze, with its amount', () => {
    const p = { epic: 'PW-1500', name: 'Planner speed for 10k-stop days', kind: 'needs_answer' as const, why: 'Waiting for an answer', hours: 1150, totalCents: 16810000 };
    expect(pendingLine(p, true)).toBe('PW-1500 Planner speed for 10k-stop days: Waiting for an answer. $168,100');
    expect(pendingLine({ ...p, totalCents: null }, false)).toBe('PW-1500 Planner speed for 10k-stop days: Waiting for an answer.');
  });

  it('explains what is not claimed', () => {
    expect(notClaimedLine({ epic: 'PW-1420', name: 'Driver chat', hours: 139, reason: 'Vendor SDK used as documented.' }))
      .toBe('PW-1420 Driver chat, 139 hours. Vendor SDK used as documented.');
  });

  it('names the people without a rate', () => {
    expect(missingRatesLine([])).toBeNull();
    expect(missingRatesLine(['Ana Ruiz', 'Kim Lee'])).toBe('No hourly cost yet for Ana Ruiz, Kim Lee. Their hours count, but not their wages. A Jira admin adds rates in the app settings.');
  });

  it('labels the freeze button and the frozen table', () => {
    expect(freezeLabel(2026)).toBe('Freeze FY2026');
    expect(frozenLine({ id: 3, at: '2026-12-15T14:00:00Z', by: 'Dana Wu', sha256: 'a'.repeat(60) + 'b7e1' })).toBe('Frozen Dec 15, 2026 by Dana Wu. sha256 aaaaaaaa…b7e1');
  });

  it('tells people without amounts who can see them', () => {
    expect(AMOUNTS_HIDDEN).toBe('Amounts are visible to Jira admins and the finance team.');
  });
});
