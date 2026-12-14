import { expect, it } from 'vitest';
import { sectionGToCsv } from '../../../src/core/sectiong/csv';
import type { FrozenTable, SectionGRow, SectionGTable } from '../../../src/core/types';

const header = '49(a) EIN,49(b) Business code,49(c) Business component,49(d) Type,49(e) Software type,49(f) Information sought,50 Direct research wages,51 Direct supervision wages,52 Direct support wages,53 Total wages,54 Supplies,55 Computer rental,56 Contract research,Proof status,Dated records';
const entity = { ein: '01-2345678', businessCode: '005141', name: 'Frozen entity' };
const amounts = { hours: 4, researchCents: 123_456, supervisionCents: 500, supportCents: 9, totalCents: 123_965 };
const row: SectionGRow = {
  ...amounts, epic: 'PW-1500', name: 'Planner speed for 10k-stop days', type49d: 'Product', software49e: 'Non-IUS',
  infoSought: 'Faster routes', cumulativePct: 100, state: 'proof', claim: 'confirmed', records: 7,
};
const table: SectionGTable = {
  fiscalYear: 2026, mode: 'real', rows: [row], aggregate: null, total: amounts,
  reportedPct: 100, backedCents: 123_965, waitingCents: 0, notClaimed: [], missingRates: [],
};
const draftWithRow = (changes: Partial<SectionGRow>) => ({ ...table, rows: [{ ...row, ...changes }] });

it('csv_has_exact_header_and_no_synthetic_row_for_an_empty_table', () => {
  expect(sectionGToCsv({ draft: { ...table, rows: [] }, entity })).toBe(header);
});

it('csv_uses_frozen_entity_identifiers_and_formats_wages_in_dollars', () => {
  const frozen: FrozenTable = {
    id: 10, fiscalYear: 2026, mode: 'real', table, entity,
    at: '2027-01-02', by: { key: 'finance', name: 'Finance' }, heads: {}, sha256: 'snapshot',
  };
  const [, line] = sectionGToCsv(frozen).split('\r\n');
  expect(line?.split(',')).toEqual([
    '01-2345678', '005141', 'PW-1500: Planner speed for 10k-stop days', 'Product', 'Non-IUS', 'Faster routes',
    '1234.56', '5.00', '0.09', '1239.65', '', '', '', 'Proof on file', '7',
  ]);
});

it('csv_business_component_includes_epic_key_and_name', () => {
  const [firstLine, line] = sectionGToCsv({ draft: table, entity }).split('\r\n');
  expect(firstLine).toBe(header);
  expect(line?.split(',')[2]).toBe('PW-1500: Planner speed for 10k-stop days');
});

it('csv_renders_both_proof_status_labels', () => {
  const draft = { ...table, rows: [row, { ...row, state: 'needs_answer' as const }] };
  expect(sectionGToCsv({ draft, entity }).split('\r\n').slice(1).map(line => line.split(',')[13]))
    .toEqual(['Proof on file', 'Needs an answer']);
});

it('csv_quotes_commas_quotes_and_line_breaks', () => {
  const draft = draftWithRow({ name: 'Route, "Planner"', infoSought: 'Line 1\r\nLine 2\nLine 3' });
  expect(sectionGToCsv({ draft, entity })).toContain(
    '\r\n01-2345678,005141,"PW-1500: Route, ""Planner""",Product,Non-IUS,"Line 1\r\nLine 2\nLine 3",',
  );
});

it('csv_neutralizes_text_formula_prefixes', () => {
  const draft = draftWithRow({ epic: '-key', infoSought: '@lookup' });
  const [, line] = sectionGToCsv({
    draft, entity: { ...entity, ein: '=formula', businessCode: '+code' },
  }).split('\r\n');
  expect(line?.split(',').slice(0, 6)).toEqual([
    "'=formula", "'+code", "'-key: Planner speed for 10k-stop days", 'Product', 'Non-IUS', "'@lookup",
  ]);
});

it('csv_neutralizes_leading_tab_and_carriage_return_in_text_cells', () => {
  const csv = sectionGToCsv({ draft: table, entity: { ...entity, ein: '\t=sheet', businessCode: '\r@sheet' } });
  expect(csv).toContain(`\r\n'\t=sheet,"'\r@sheet",`);
});

it('csv_leaves_null_wages_and_unavailable_expense_columns_blank', () => {
  const draft = draftWithRow({
    researchCents: null, supervisionCents: null, supportCents: null, totalCents: null,
  });
  const [, line] = sectionGToCsv({ draft, entity }).split('\r\n');
  expect(line?.split(',').slice(6, 13)).toEqual(['', '', '', '', '', '', '']);
});

it('csv_appends_aggregate_after_named_rows', () => {
  const draft = { ...table, aggregate: { ...amounts, count: 2 } };
  const lines = sectionGToCsv({ draft, entity }).trimEnd().split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[1]?.split(',')[2]).toBe('PW-1500: Planner speed for 10k-stop days');
});

it('csv_names_aggregate_business_components_row', () => {
  const draft = { ...table, aggregate: { ...amounts, count: 2 } };
  expect(sectionGToCsv({ draft, entity }).split('\r\n')[2]?.split(',')).toEqual([
    '01-2345678', '005141', 'Aggregate Business Components', '', '', '',
    '1234.56', '5.00', '0.09', '1239.65', '', '', '', '', '',
  ]);
});
