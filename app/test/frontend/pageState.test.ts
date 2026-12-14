// What the page shows when switching between sample data and real data.
import { describe, expect, it } from 'vitest';
import { LEDGER_VIEWS, sectionGViews } from '../../src/frontend/fixtures/views';
import { INITIAL_PAGE, type PageData, isShown, pageData } from '../../src/frontend/shared/pageState';
import { buildSectionG } from '../../src/core/sectiong/table';

const real = { ...LEDGER_VIEWS.both, mode: 'real' as const };
const sample = { ...LEDGER_VIEWS.both, mode: 'sample' as const };
const amounts = sectionGViews(buildSectionG).finance;
const forbidden = new Error('FORBIDDEN: amounts');

/** The page on real data, with amounts visible. */
function showingReal(): PageData {
  const s = pageData(INITIAL_PAGE, { t: 'loaded', req: INITIAL_PAGE.req, ledger: { ok: true, value: real }, sectionG: { ok: true, value: amounts } });
  expect(s.sectionG).not.toBeNull();
  return s;
}

describe('pageData', () => {
  it('starts asking without a mode, so the server picks one', () => {
    expect(INITIAL_PAGE).toMatchObject({ mode: undefined, ledger: null, sectionG: null });
  });

  it('clears the previous mode before loading the new one', () => {
    const s = pageData(showingReal(), { t: 'switch', mode: 'sample', req: 2 });
    expect(s).toMatchObject({ mode: 'sample', ledger: null, sectionG: null, ledgerError: null, sectionGError: null });
    expect(s.req).toBe(2);
  });

  it('shows the error, and no amounts from before, when Section G is refused in the new mode', () => {
    let s = pageData(showingReal(), { t: 'switch', mode: 'sample', req: 2 });
    s = pageData(s, { t: 'loaded', req: s.req, ledger: { ok: true, value: sample }, sectionG: { ok: false, error: forbidden } });
    expect(s.sectionG).toBeNull();
    expect(s.sectionGError).toBe('You don\'t have permission to do this.');
    expect(s.ledger?.mode).toBe('sample');
  });

  it('ignores a late answer that belongs to the mode it left', () => {
    const before = showingReal();
    const s = pageData(before, { t: 'switch', mode: 'sample', req: 2 });
    const late = pageData(s, { t: 'loaded', req: before.req, ledger: { ok: true, value: real }, sectionG: { ok: true, value: amounts } });
    expect(late).toBe(s);
  });

  it('keeps what it shows while it reloads the same mode', () => {
    const before = showingReal();
    const s = pageData(before, { t: 'reload', req: 2 });
    expect(s.req).toBe(2);
    expect(s.sectionG).toBe(before.sectionG);
  });

  it('shows the error instead of the old table when a reload fails', () => {
    let s = pageData(showingReal(), { t: 'reload', req: 2 });
    s = pageData(s, { t: 'loaded', req: s.req, ledger: { ok: true, value: real }, sectionG: { ok: false, error: new Error('boom') } });
    expect(s.sectionG).toBeNull();
    expect(s.sectionGError).toBe('Something went wrong. Try again.');
  });

  it('knows which mode is shown, also when the server picked it', () => {
    const before = showingReal();
    expect(before.mode).toBeUndefined();
    expect(isShown(before, 'real')).toBe(true);
    expect(isShown(before, 'sample')).toBe(false);
  });
});
