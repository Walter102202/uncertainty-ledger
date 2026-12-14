import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildSectionG, tableSha } from '../../../src/core/sectiong/table';
import type { Component, Evaluation, HoursRow, IssueRole, Rate, SectionGInput } from '../../../src/core/types';

const rates: Rate[] = [
  { person: 'ana', name: 'Ana', hourlyCostCents: 10_000, rateClass: 'research' },
  { person: 'luis', name: 'Luis', hourlyCostCents: 15_000, rateClass: 'supervision' },
  { person: 'kim', name: 'Kim', hourlyCostCents: 6_000, rateClass: 'support' },
];

function component(epic: string, roles: Record<string, IssueRole> = { A: 'research' },
  verdict: Evaluation['verdict'] = 'proof_on_file', patch: Partial<Component> = {}): Component {
  const test = { status: 'missing', quote: null } as const;
  return {
    epic, projectKey: 'LAB', name: 'Component ' + epic, isSample: false,
    type49d: 'Product', software49e: null, verdict,
    latest: {
      verdict, reason: 'Model reason', evidence: [], dropped: [],
      tests: { permitted_purpose: test, technological: test, uncertainty: test, experimentation: test },
      issues: Object.entries(roles).map(([key, role]) => ({ key, role, exclusionReason: null })),
      questions: [], infoSought: [],
    },
    inputHash: null, truncated: false, claim: 'unconfirmed', withdrawnReason: null,
    confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    state: 'idle', lastError: null, ...patch,
  };
}

function hours(epic: string, issue: string, logged: number,
  person = { key: 'ana', name: 'Ana' }, started = '2026-06-15T00:00:00Z'): HoursRow {
  return { epic, issue, worklogId: [epic, issue, person.key, started].join('/'), person, started, seconds: logged * 3600 };
}

const input = (components: Component[], logs: HoursRow[], patch: Partial<SectionGInput> = {}): SectionGInput =>
  ({ fiscalYear: 2026, mode: 'real', components, hours: logs, rates, records: {}, ...patch });

function byHours(values: [string, number][], patch: Partial<SectionGInput> = {}) {
  return buildSectionG(input(values.map(([epic]) => component(epic)), values.map(([epic, h]) => hours(epic, 'A', h)), patch));
}

it('worked_example', () => {
  const luis = { key: 'luis', name: 'Luis' };
  const kim = { key: 'kim', name: 'Kim' };
  const t = buildSectionG(input([
    component('E1', { A: 'research', B: 'support', C: 'excluded' }),
    component('E2', undefined, 'needs_answer'),
    component('E3'),
  ], [
    hours('E1', 'A', 10), hours('E1', 'A', 2, luis), hours('E1', 'A', 1, kim),
    hours('E1', 'B', 5, kim), hours('E1', 'B', 1, luis), hours('E1', 'C', 8),
    hours('E2', 'A', 12), hours('E3', 'A', 1),
  ], { records: { E1: 5 } }));
  expect(t.rows.map(r => r.epic)).toEqual(['E1', 'E2']);
  expect(t.rows[0]).toMatchObject({
    researchCents: 106_000, supervisionCents: 45_000, supportCents: 30_000,
    totalCents: 181_000, cumulativePct: 58.2, hours: 19, records: 5, state: 'proof',
  });
  expect(t.rows[1]).toMatchObject({ totalCents: 120_000, cumulativePct: 96.8, state: 'needs_answer' });
  expect(t.aggregate).toMatchObject({ count: 1, totalCents: 10_000 });
  expect(t.total.totalCents).toBe(311_000);
  expect(t.reportedPct).toBe(96.8);
  expect(t.backedCents).toBe(191_000);
  expect(t.waitingCents).toBe(120_000);
});

it('eighty_percent_is_inclusive', () => {
  const t = byHours([['E1', 40], ['E2', 40], ['E3', 10], ['E4', 10]]);
  expect(t.rows.map(r => r.epic)).toEqual(['E1', 'E2']);
  expect(t.reportedPct).toBe(80);
  expect(t.aggregate?.count).toBe(2);
});

it('caps_at_fifty', () => {
  const t = byHours(Array.from({ length: 100 }, (_, idx) => ['E' + idx, 1]));
  expect(t.rows).toHaveLength(50);
  expect(t.reportedPct).toBe(50);
  expect(t.aggregate).toMatchObject({ count: 50, totalCents: 500_000 });
});

it('ties_break_by_epic_key', () => {
  const t = byHours([['E3', 10], ['E2', 10], ['E1', 10]]);
  expect(t.rows.map(r => r.epic)).toEqual(['E1', 'E2', 'E3']);
});

it('no_rates_gives_null_amounts_sorted_by_hours', () => {
  const t = byHours([['E1', 1], ['E2', 10]], { rates: [] });
  expect(t.rows.map(r => r.epic)).toEqual(['E2', 'E1']);
  const amounts = { researchCents: null, supervisionCents: null, supportCents: null, totalCents: null };
  expect(t.total).toEqual({ hours: 11, ...amounts });
  for (const row of t.rows) expect(row).toMatchObject({ ...amounts, cumulativePct: null });
  expect(t).toMatchObject({ reportedPct: null, backedCents: null, waitingCents: null, missingRates: ['Ana'] });
});

it('missing_rate_is_listed', () => {
  const noRate = { key: 'sam', name: 'Sam' };
  const t = buildSectionG(input([component('E1', { A: 'research', B: 'support' })], [
    hours('E1', 'A', 1), hours('E1', 'A', 2, noRate), hours('E1', 'B', 3, noRate),
  ]));
  expect(t.rows[0]).toMatchObject({ hours: 6, totalCents: 10_000 });
  expect(t.missingRates).toEqual(['Sam']);
});

it('hours_outside_calendar_year_are_ignored', () => {
  const logs = [
    hours('E1', 'A', 20, undefined, '2025-12-31T22:59:59-01:00'),
    hours('E1', 'A', 2, undefined, '2025-12-31T23:00:00-01:00'),
    hours('E1', 'A', 3, undefined, '2027-01-01T00:59:59+01:00'),
    hours('E1', 'A', 30, undefined, '2026-12-31T23:00:00-01:00'),
  ];
  const t = buildSectionG(input([component('E1')], logs));
  expect(t.total).toMatchObject({ hours: 5, totalCents: 50_000 });
});

it('routine_and_withdrawn_go_to_not_claimed', () => {
  const comps = [
    component('E1', undefined, 'routine'),
    component('E2', undefined, 'proof_on_file', { claim: 'withdrawn', withdrawnReason: 'Owner withdrew' }),
  ];
  const t = buildSectionG(input(comps, [hours('E1', 'A', 2), hours('E2', 'A', 3)]));
  expect(t.rows).toEqual([]);
  expect(t.notClaimed).toEqual([
    { epic: 'E1', name: 'Component E1', hours: 2, reason: 'Model reason' },
    { epic: 'E2', name: 'Component E2', hours: 3, reason: 'Owner withdrew' },
  ]);
});

it('component_without_hours_in_year_goes_to_not_claimed', () => {
  const t = buildSectionG(input([component('E1'), component('E2', undefined, 'needs_answer')], [
    hours('E1', 'A', 1, undefined, '2025-12-31'),
  ]));
  expect(t.rows).toEqual([]);
  expect(t.notClaimed).toEqual(['E1', 'E2'].map(epic => ({
    epic, name: 'Component ' + epic, hours: 0, reason: 'No hours logged in FY2026',
  })));
});

it('unevaluated_components_with_hours_in_the_year_are_not_claimed', () => {
  const pending = (epic: string) => component(epic, {}, 'proof_on_file', { verdict: null, latest: null });
  const t = buildSectionG(input([pending('E1'), pending('E2')], [
    hours('E1', 'A', 2), hours('E1', 'E1', 3), hours('E2', 'A', 1, undefined, '2025-12-31'),
  ]));
  expect(t.rows).toEqual([]);
  expect(t.notClaimed).toEqual([{ epic: 'E1', name: 'Component E1', hours: 5, reason: 'Not evaluated yet' }]);
});

it('not_claimed_hours_include_excluded_unclassified_and_epic_worklogs', () => {
  const t = buildSectionG(input([component('E1', { A: 'research', B: 'excluded' }, 'routine')], [
    hours('E1', 'A', 1), hours('E1', 'B', 2), hours('E1', 'C', 3), hours('E1', 'E1', 4),
    hours('E1', 'B', 10, undefined, '2025-12-31'),
  ]));
  expect(t.notClaimed).toEqual([{ epic: 'E1', name: 'Component E1', hours: 10, reason: 'Model reason' }]);
});

it.each(['proof_on_file', 'needs_answer'] as const)('reports_hours_only_on_noncounting_tickets_for_%s', verdict => {
  const t = buildSectionG(input([component('E1', { A: 'excluded' }, verdict)], [
    hours('E1', 'A', 2), hours('E1', 'E1', 1),
  ]));
  expect(t.rows).toEqual([]);
  expect(t.notClaimed).toEqual([{ epic: 'E1', name: 'Component E1', hours: 3,
    reason: 'Hours in FY2026 are only on tickets that do not count' }]);
});

it('epic_worklogs_never_add_wages_even_when_classified_as_research', () => {
  const t = buildSectionG(input([component('E1', { A: 'support', E1: 'research' })], [
    hours('E1', 'A', 2), hours('E1', 'E1', 3),
    hours('E1', 'E1', 4, { key: 'luis', name: 'Luis' }),
  ]));
  expect(t.total).toEqual({ hours: 2, researchCents: 0, supervisionCents: 0, supportCents: 20_000, totalCents: 20_000 });
});

it('sample_and_real_never_mix', () => {
  const i = input([component('R'), component('S', undefined, 'proof_on_file', { isSample: true })],
    [hours('R', 'A', 1), hours('S', 'A', 20)]);
  const real = buildSectionG(i);
  const sample = buildSectionG({ ...i, mode: 'sample' });
  expect(real.rows.map(r => r.epic)).toEqual(['R']);
  expect(sample.rows.map(r => r.epic)).toEqual(['S']);
  expect(real.total.hours).toBe(1);
  expect(sample.total.hours).toBe(20);
  expect(real.notClaimed).toEqual([]);
  expect(sample.notClaimed).toEqual([]);
});

it('empty_input_gives_empty_table', () => {
  expect(buildSectionG(input([], [], { rates: [] }))).toEqual({
    fiscalYear: 2026, mode: 'real', rows: [], aggregate: null,
    total: { hours: 0, researchCents: null, supervisionCents: null, supportCents: null, totalCents: null },
    reportedPct: null, backedCents: null, waitingCents: null, notClaimed: [], missingRates: [],
  });
});

it('backed_plus_waiting_equals_total', () => {
  const comps = [component('E1'), component('E2', undefined, 'needs_answer'), component('E3')];
  const t = buildSectionG(input(comps, [hours('E1', 'A', 8), hours('E2', 'A', 1), hours('E3', 'A', 1)]));
  expect(t.rows.map(r => r.epic)).toEqual(['E1']);
  expect(t.backedCents).toBe(90_000);
  expect(t.waitingCents).toBe(10_000);
  expect(t.backedCents! + t.waitingCents!).toBe(t.total.totalCents);
});

it('rounds_once_per_person_and_issue', () => {
  const t = buildSectionG(input([component('E1', { A: 'research', B: 'support' })], [
    hours('E1', 'A', 0.005), hours('E1', 'A', 0.005, undefined, '2026-06-16'),
    hours('E1', 'B', 0.005),
  ], { rates: [{ ...rates[0]!, hourlyCostCents: 100 }] }));
  expect(t.total).toMatchObject({ researchCents: 1, supportCents: 1, totalCents: 2 });
});

it('confirmed_component_uses_approved_information_sought', () => {
  const confirmed = component('E1', undefined, 'proof_on_file', { claim: 'confirmed', infoSoughtApproved: 'Approved wording' });
  const draft = component('E2');
  for (const c of [confirmed, draft]) {
    c.latest!.infoSought = ['First quoted phrase.', 'Second quoted phrase.'].map(text => ({
      issue: 'A', text, source: { kind: 'description', id: 'issue:A:description', author: null, date: null },
    }));
  }
  const t = buildSectionG(input([confirmed, draft], [hours('E1', 'A', 1), hours('E2', 'A', 1)]));
  expect(t.rows.map(r => r.infoSought)).toEqual(['Approved wording', 'First quoted phrase. Second quoted phrase.']);
});

it('table_sha_hashes_recursively_sorted_keys', () => {
  const t = buildSectionG(input([], [], { rates: [] }));
  const canonical = '{"aggregate":null,"backedCents":null,"fiscalYear":2026,"missingRates":[],"mode":"real",'
    + '"notClaimed":[],"reportedPct":null,"rows":[],"total":{"hours":0,"researchCents":null,"supervisionCents":null,'
    + '"supportCents":null,"totalCents":null},"waitingCents":null}';
  expect(tableSha(t)).toBe(createHash('sha256').update(canonical).digest('hex'));
  expect(tableSha({ ...t, fiscalYear: 2027 })).not.toBe(tableSha(t));
});
