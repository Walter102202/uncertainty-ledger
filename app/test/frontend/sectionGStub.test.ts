// The buildSectionG stand-in must give the same results as the real rules; otherwise the fixtures would lie.
import { describe, expect, it } from 'vitest';
import type { Component, HoursRow, IssueRole, Rate, Verdict } from '../../src/core/types';
import { buildSectionGStub } from './support/sectionGStub';

const person = (key: string) => ({ key, name: key });
const rates: Rate[] = [
  { person: 'ana', name: 'ana', hourlyCostCents: 10000, rateClass: 'research' },
  { person: 'luis', name: 'luis', hourlyCostCents: 15000, rateClass: 'supervision' },
  { person: 'kim', name: 'kim', hourlyCostCents: 6000, rateClass: 'support' },
];
function comp(epic: string, verdict: Verdict, issues: [string, IssueRole][]): Component {
  return {
    epic, projectKey: 'P', name: epic, isSample: false, type49d: 'All Others', software49e: null, verdict, inputHash: 'h', truncated: false,
    latest: { verdict, reason: '', evidence: [], tests: {} as never, issues: issues.map(([key, role]) => ({ key, role, exclusionReason: null })),
      questions: [], infoSought: [], dropped: [] },
    claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    state: 'idle', lastError: null,
  };
}
const h = (epic: string, issue: string, who: string, hours: number): HoursRow =>
  ({ epic, issue, worklogId: `${issue}-${who}-${hours}`, person: person(who), started: '2026-03-01T10:00:00Z', seconds: hours * 3600 });

describe('buildSectionGStub', () => {
  it('matches the worked example', () => {
    const t = buildSectionGStub({
      fiscalYear: 2026, mode: 'real', rates, records: {},
      components: [comp('E1', 'proof_on_file', [['A', 'research'], ['B', 'support'], ['C', 'excluded']]),
        comp('E2', 'needs_answer', [['D', 'research']]), comp('E3', 'proof_on_file', [['F', 'research']])],
      hours: [h('E1', 'A', 'ana', 10), h('E1', 'A', 'luis', 2), h('E1', 'A', 'kim', 1), h('E1', 'B', 'kim', 5), h('E1', 'B', 'luis', 1),
        h('E1', 'C', 'ana', 8), h('E2', 'D', 'ana', 12), h('E3', 'F', 'ana', 1)],
    });
    expect(t.rows.map((r) => r.epic)).toEqual(['E1', 'E2']);
    expect(t.rows[0]).toMatchObject({ researchCents: 106000, supervisionCents: 45000, supportCents: 30000, totalCents: 181000, cumulativePct: 58.2 });
    expect(t.rows[1]).toMatchObject({ totalCents: 120000, cumulativePct: 96.8 });
    expect(t.aggregate).toMatchObject({ totalCents: 10000, count: 1 });
    expect(t.total.totalCents).toBe(311000);
    expect(t.reportedPct).toBe(96.8);
    expect(t.backedCents).toBe(191000);
    expect(t.waitingCents).toBe(120000);
  });

  it('stops listing at 80% inclusive', () => {
    const t = buildSectionGStub({
      fiscalYear: 2026, mode: 'real', rates, records: {},
      components: ['W', 'X', 'Y', 'Z'].map((e) => comp(e, 'proof_on_file', [[`${e}1`, 'research']])),
      hours: [h('W', 'W1', 'ana', 40), h('X', 'X1', 'ana', 40), h('Y', 'Y1', 'ana', 10), h('Z', 'Z1', 'ana', 10)],
    });
    expect(t.rows.map((r) => r.epic)).toEqual(['W', 'X']);
    expect(t.aggregate?.count).toBe(2);
  });
});
