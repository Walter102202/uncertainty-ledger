// The Diagnostics section of the admin page, as pure logic. It shows only if getDiagnostics does not
// answer FORBIDDEN (the server requires an admin and UL_DIAGNOSTICS=1). From here you run the prompt regression
// and the store self-test; the full report is copied as JSON into the results file.
import type { Diagnostics, RegressionReport, Suite } from '../../core/types';
import type { RegressionDetail, SelfTestResult } from './api';
import { errorText, hasCode } from './errors';
import type { Settled } from './pageState';

export type { RegressionDetail } from './api';

export const REGRESSION_POLL_EVERY_MS = 5000;
/** The 'all' suite with 5 runs ends in about 15 minutes; the server gives up on what has not finished 20 minutes later */
export const REGRESSION_POLL_FOR_MS = 45 * 60 * 1000;

// 'v2' is the value saved in regression jobs since 2026-12-08: it means "the prompt the app uses". That prompt
// became v3 on 2026-12-09; the screen names it by its version.
type Prompt = 'original' | 'v2';
const promptName = (p: string): string => (p === 'v2' ? 'v3' : p);
export interface RegressionForm { model: string; prompt: Prompt; suite: Suite; runs: number }

export const MODEL_OPTIONS = [
  { label: 'Claude Haiku 5.5 (claude-haiku-5-5)', value: 'claude-haiku-5-5' },
  { label: 'Claude Sonnet 5.5 (claude-sonnet-5-5)', value: 'claude-sonnet-5-5' },
];
export const PROMPT_OPTIONS: { label: string; value: Prompt }[] = [
  { label: 'original (baseline of 2026-12-06, frozen suite only)', value: 'original' },
  { label: 'v3 (the prompt the app uses)', value: 'v2' },
];
export const SUITE_OPTIONS: { label: string; value: Suite }[] = [
  { label: 'frozen (the 10 frozen cases)', value: 'frozen' },
  { label: 'adversarial', value: 'adversarial' },
  { label: 'sample (the 5 sample expectations)', value: 'sample' },
  { label: 'all', value: 'all' },
];
export const MAX_RUNS = 5;
export const RUN_OPTIONS = Array.from({ length: MAX_RUNS }, (_, i) => ({ label: String(i + 1), value: i + 1 }));

const ORIGINAL_ONLY_FROZEN = 'The original prompt runs only the frozen suite.';
const BAD_RUNS = `Runs must be a whole number from 1 to ${MAX_RUNS}.`;

export function DEFAULT_FORM(primary: string): RegressionForm {
  const model = MODEL_OPTIONS.some((o) => o.value === primary) ? primary : 'claude-haiku-5-5';
  return { model, prompt: 'v2', suite: 'frozen', runs: 3 };
}

/** Picking the 'original' prompt leads to the 'frozen' suite, the only one it can run. */
export function regressionForm(f: RegressionForm, patch: Partial<RegressionForm>): RegressionForm {
  const next = { ...f, ...patch };
  return patch.prompt === 'original' ? { ...next, suite: 'frozen' } : next;
}

/** The same rules as checkStart on the server, so a call is not spent on something that will be rejected. */
export function formError(f: RegressionForm): string | null {
  if (f.prompt === 'original' && f.suite !== 'frozen') return ORIGINAL_ONLY_FROZEN;
  if (!Number.isInteger(f.runs) || f.runs < 1 || f.runs > MAX_RUNS) return BAD_RUNS;
  return null;
}

/** Errors arrive as `CODE: text`. In this section, for admins only, the server text is shown. */
export function serverText(e: unknown): string {
  const m = e instanceof Error ? /\b[A-Z][A-Z0-9_]+: (.+)$/s.exec(e.message) : null;
  return m?.[1]?.trim() || errorText(e);
}

export type DiagnosticsSection = { kind: 'hidden' } | { kind: 'shown'; data: Diagnostics } | { kind: 'error'; text: string };

export function diagnosticsSection(r: Settled<Diagnostics>): DiagnosticsSection {
  if (r.ok) return { kind: 'shown', data: r.value };
  if (hasCode(r.error, 'FORBIDDEN')) return { kind: 'hidden' };
  return { kind: 'error', text: serverText(r.error) };
}

const n = (x: number): string => x.toLocaleString('en-US');

export function diagnosticsLines(d: Diagnostics): { label: string; value: string }[] {
  return [
    { label: 'Model', value: `${d.models.primary}, ${d.models.fallback ? `fallback ${d.models.fallback}` : 'no fallback'}` },
    { label: 'Evaluation', value: d.paused ? 'Paused' : 'Running' },
    { label: 'Evaluations', value: `${n(d.usage.evalToday)} today, ${n(d.usage.evalTotal)} in total` },
    { label: 'Diagnostic calls', value: `${n(d.usage.diagTotal)} in total` },
    { label: 'Tokens', value: `${n(d.usage.inputTokens)} in, ${n(d.usage.outputTokens)} out` },
    { label: 'Last error', value: d.lastError ?? 'None' },
  ];
}

export interface RunRow { run: number; hits: number; falseAlarms: number; failed: string; rescued: string }

export function runRows(r: RegressionReport): RunRow[] {
  const list = (xs: string[]) => (xs.length > 0 ? xs.join(', ') : '—');
  return r.runs.map((x, i) => ({ run: i + 1, hits: x.hits, falseAlarms: x.falseAlarms, failed: list(x.failed), rescued: list(x.rescuedByVerifier) }));
}

export function totalsLines(r: RegressionReport): string[] {
  return [
    `Adversarial: ${r.adversarial.hits} of ${r.adversarial.of}.`,
    `Sample: ${r.sample.hits} of ${r.sample.of}.`,
    `Tokens: ${n(r.inputTokens)} in, ${n(r.outputTokens)} out.`,
  ];
}

const hasProgress = (r: RegressionReport): r is RegressionDetail =>
  typeof (r as Partial<RegressionDetail>).planned === 'number' && typeof (r as Partial<RegressionDetail>).completed === 'number';

export function progressLine(r: RegressionReport): string {
  const what = `${r.model}, prompt ${promptName(r.prompt)}, suite ${r.suite}.`;
  if (!hasProgress(r)) return `${r.done ? 'Done.' : 'Running.'} ${what}`;
  return r.done
    ? `Done: ${r.completed} of ${r.planned} cases. ${what}`
    : `Running: ${r.completed} of ${r.planned} cases finished. ${what}`;
}

/** The full report, with the detail of each case, as it came from the server. */
export function reportJson(r: RegressionReport): string {
  return JSON.stringify(r, null, 2);
}

export function selfTestSummary(results: SelfTestResult[]): { ok: boolean; title: string; lines: string[] } {
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) return { ok: true, title: `All ${results.length} store checks passed`, lines: [] };
  return {
    ok: false,
    title: `${failed.length} of ${results.length} store checks failed`,
    lines: failed.map((r) => `${r.name}: ${r.error ?? 'failed'}`),
  };
}
