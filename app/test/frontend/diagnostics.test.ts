// The Diagnostics section of the admin page: only for whoever the server lets in,
// the regression with its form and progress, the full JSON to copy, and the store self-test.
import { describe, expect, it } from 'vitest';
import type { Diagnostics, RegressionReport } from '../../src/core/types';
import {
  DEFAULT_FORM, MODEL_OPTIONS, PROMPT_OPTIONS, REGRESSION_POLL_EVERY_MS, RUN_OPTIONS, SUITE_OPTIONS, type RegressionDetail,
  diagnosticsLines, diagnosticsSection, formError, progressLine, regressionForm, reportJson, runRows, selfTestSummary, serverText, totalsLines,
} from '../../src/frontend/shared/diagnostics';

const report = (patch: Partial<RegressionDetail> = {}): RegressionDetail => ({
  model: 'claude-sonnet-5-5', prompt: 'v2', suite: 'all',
  runs: [
    { hits: 10, falseAlarms: 0, failed: [], rescuedByVerifier: ['caso-07'] },
    { hits: 9, falseAlarms: 1, failed: ['caso-04', 'adv-2'], rescuedByVerifier: [] },
  ],
  sample: { hits: 9, of: 10 }, adversarial: { hits: 5, of: 6 }, inputTokens: 1_234_567, outputTokens: 45_678, done: false,
  startedAt: '2026-12-09T14:00:00Z', planned: 36, completed: 20, items: [{ item: 0, name: 'caso-01' }], ...patch,
});

const diag = (patch: Partial<Diagnostics> = {}): Diagnostics => ({
  models: { primary: 'claude-sonnet-5-5', fallback: null }, paused: false,
  usage: { evalToday: 4, evalTotal: 37, diagTotal: 120, inputTokens: 2_500_000, outputTokens: 90_000 },
  lastError: null, lastRegression: null, ...patch,
});

describe('diagnosticsSection: shown only when the server lets this person in', () => {
  it('hides the section when getDiagnostics answers FORBIDDEN', () => {
    expect(diagnosticsSection({ ok: false, error: new Error('FORBIDDEN: Diagnostics are off on this site.') })).toEqual({ kind: 'hidden' });
  });

  it('shows the data when it arrives', () => {
    const d = diag();
    expect(diagnosticsSection({ ok: true, value: d })).toEqual({ kind: 'shown', data: d });
  });

  it('shows any other error inside the section, with the server text', () => {
    expect(diagnosticsSection({ ok: false, error: new Error('There was an error invoking the function - NOT_READY: The store is migrating.') }))
      .toEqual({ kind: 'error', text: 'The store is migrating.' });
  });
});

describe('serverText: errors arrive as CODE: text', () => {
  it('keeps the text after the code', () => {
    expect(serverText(new Error('BAD_INPUT: Runs must be a whole number from 1 to 5.'))).toBe('Runs must be a whole number from 1 to 5.');
  });

  it('falls back to the fixed text when there is no CODE: text', () => {
    expect(serverText(new Error('boom'))).toBe('Something went wrong. Try again.');
    expect(serverText('x')).toBe('Something went wrong. Try again.');
  });
});

describe('diagnosticsLines', () => {
  it('shows the models, usage, tokens and the last error', () => {
    expect(diagnosticsLines(diag({ lastError: 'PW-1500: rate_limited' }))).toEqual([
      { label: 'Model', value: 'claude-sonnet-5-5, no fallback' },
      { label: 'Evaluation', value: 'Running' },
      { label: 'Evaluations', value: '4 today, 37 in total' },
      { label: 'Diagnostic calls', value: '120 in total' },
      { label: 'Tokens', value: '2,500,000 in, 90,000 out' },
      { label: 'Last error', value: 'PW-1500: rate_limited' },
    ]);
  });

  it('says when evaluation is paused, names the fallback and says when there is no error', () => {
    const lines = diagnosticsLines(diag({ paused: true, models: { primary: 'claude-sonnet-5-5', fallback: 'claude-haiku-5-5' } }));
    expect(lines[0]?.value).toBe('claude-sonnet-5-5, fallback claude-haiku-5-5');
    expect(lines[1]?.value).toBe('Paused');
    expect(lines[5]?.value).toBe('None');
  });
});

describe('the regression form', () => {
  it('offers Haiku and Sonnet (never Opus), both prompts, the four suites and 1 to 5 runs', () => {
    expect(MODEL_OPTIONS.map((o) => o.value)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    expect(PROMPT_OPTIONS.map((o) => o.value)).toEqual(['original', 'v2']);
    expect(SUITE_OPTIONS.map((o) => o.value)).toEqual(['frozen', 'adversarial', 'sample', 'all']);
    expect(RUN_OPTIONS.map((o) => o.value)).toEqual([1, 2, 3, 4, 5]);
  });

  it('names the prompt the app uses by its version, v3, while the stored value stays v2', () => {
    expect(PROMPT_OPTIONS.find((o) => o.value === 'v2')?.label).toBe('v3 (the prompt the app uses)');
  });

  it('starts from the primary model, prompt v2, the frozen suite and 3 runs', () => {
    expect(DEFAULT_FORM('claude-sonnet-5-5')).toEqual({ model: 'claude-sonnet-5-5', prompt: 'v2', suite: 'frozen', runs: 3 });
    expect(DEFAULT_FORM('some-other-model').model).toBe('claude-haiku-5-5');
  });

  it('moves to the frozen suite when the original prompt is picked', () => {
    const f = regressionForm({ ...DEFAULT_FORM('claude-sonnet-5-5'), suite: 'all' }, { prompt: 'original' });
    expect(f).toMatchObject({ prompt: 'original', suite: 'frozen' });
  });

  it('rejects another suite with the original prompt', () => {
    const f = regressionForm({ ...DEFAULT_FORM('claude-sonnet-5-5'), prompt: 'original' }, { suite: 'sample' });
    expect(formError(f)).toBe('The original prompt runs only the frozen suite.');
    expect(formError({ ...f, suite: 'frozen' })).toBeNull();
  });

  it('rejects runs outside 1 to 5', () => {
    expect(formError({ ...DEFAULT_FORM('claude-sonnet-5-5'), runs: 0 })).toBe('Runs must be a whole number from 1 to 5.');
    expect(formError({ ...DEFAULT_FORM('claude-sonnet-5-5'), runs: 6 })).toBe('Runs must be a whole number from 1 to 5.');
    expect(formError({ ...DEFAULT_FORM('claude-sonnet-5-5'), runs: 2.5 })).toBe('Runs must be a whole number from 1 to 5.');
  });
});

describe('the regression report', () => {
  it('asks every 5 seconds while it runs', () => {
    expect(REGRESSION_POLL_EVERY_MS).toBe(5000);
  });

  it('has one row per run with hits, false alarms, failed and rescued cases', () => {
    expect(runRows(report())).toEqual([
      { run: 1, hits: 10, falseAlarms: 0, failed: '—', rescued: 'caso-07' },
      { run: 2, hits: 9, falseAlarms: 1, failed: 'caso-04, adv-2', rescued: '—' },
    ]);
  });

  it('adds up adversarial, sample and tokens', () => {
    expect(totalsLines(report())).toEqual([
      'Adversarial: 5 of 6.',
      'Sample: 9 of 10.',
      'Tokens: 1,234,567 in, 45,678 out.',
    ]);
  });

  it('says how far it got, and when it is done', () => {
    expect(progressLine(report())).toBe('Running: 20 of 36 cases finished. claude-sonnet-5-5, prompt v3, suite all.');
    expect(progressLine(report({ done: true, completed: 36 }))).toBe('Done: 36 of 36 cases. claude-sonnet-5-5, prompt v3, suite all.');
  });

  it('reads a last regression that has no progress counts', () => {
    const { startedAt: _s, planned: _p, completed: _c, items: _i, ...base } = report();
    const last: RegressionReport = { ...base, done: true };
    expect(progressLine(last)).toBe('Done. claude-sonnet-5-5, prompt v3, suite all.');
  });

  it('copies the full report as JSON, with the detail of every case', () => {
    const r = report();
    expect(JSON.parse(reportJson(r))).toEqual(r);
    expect(reportJson(r)).toContain('\n  "items": [');
  });
});

describe('selfTestSummary', () => {
  it('lists only the checks that failed, with their error', () => {
    expect(selfTestSummary([{ name: 'appendLedger', ok: true }, { name: 'reserveUsage', ok: false, error: 'limit not enforced' }, { name: 'claimJobItem', ok: false }]))
      .toEqual({ ok: false, title: '2 of 3 store checks failed', lines: ['reserveUsage: limit not enforced', 'claimJobItem: failed'] });
  });

  it('says so when every check passed', () => {
    expect(selfTestSummary([{ name: 'appendLedger', ok: true }, { name: 'reserveUsage', ok: true }]))
      .toEqual({ ok: true, title: 'All 2 store checks passed', lines: [] });
  });
});
