// Scenario for the evaluation tests: the epic from case 08 (Parcelwise), with the vague sentence in PW-1502,
// what the engineer answers and what the model "says", in the shape of record_evaluation.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { caseToSnapshot } from '../../src/core/ai/cases';
import { buildPrompt } from '../../src/core/ai/prompt';
import { verifyEvaluation } from '../../src/core/ai/verify';
import type { EpicSnapshot, FrozenCase, IssueRole, IssueSnap, QuestionDraft, TestKey, Verdict } from '../../src/core/types';
import type { EvalCore } from '../../src/app/evaluateEpic';
import { ANA } from './build';

export const EPIC = 'PW-1500';
export const VAGUE = "tried a few things, the obvious ones didn't help much";
export const ANSWER = 'Tried 3. We did not know if any local search could plan 10k stops under 2 min. '
  + '(1) Caching the distance matrix: no gain. (2) Parallel local search: 2x faster but worse routes. '
  + '(3) New neighborhood moves with pruning: 5k stops went from 14 min to 50 s, kept.';

/** The epic from case 08, with Ana as assignee of every ticket and full ISO dates */
export function planner(): EpicSnapshot {
  const raw = JSON.parse(readFileSync(join(__dirname, '..', '..', 'src', 'regression', 'cases', 'caso-08.json'), 'utf8')) as FrozenCase;
  const s = caseToSnapshot(raw);
  const iso = (d: string) => (d.length === 10 ? `${d}T09:00:00.000Z` : d);
  const fix = (i: IssueSnap): IssueSnap => ({
    ...i, assignee: ANA, created: iso(i.created), resolved: i.resolved ? iso(i.resolved) : null,
    comments: i.comments.map((c) => ({ ...c, created: iso(c.created) })),
    worklogs: i.worklogs.map((w) => ({ ...w, started: iso(w.started) })),
  });
  return { ...s, epic: fix(s.epic), issues: s.issues.map(fix) };
}

type Cite = [issue: string, text: string];
const ALL_TESTS: TestKey[] = ['permitted_purpose', 'technological', 'uncertainty', 'experimentation'];

/** The record_evaluation arguments as the model returns them (no sources: verifyEvaluation adds them) */
export function says(s: EpicSnapshot, verdict: Verdict, o: { shown?: Partial<Record<TestKey, Cite>>; questions?: QuestionDraft[]; roles?: Record<string, IssueRole> } = {}) {
  const cite = (c: Cite | undefined) => (c ? { issue: c[0], text: c[1] } : null);
  const tests = Object.fromEntries(ALL_TESTS.map((t) => [t, { status: o.shown?.[t] ? 'shown' : 'missing', quote: cite(o.shown?.[t]) }]));
  return {
    verdict, reason: `The model says ${verdict}.`,
    evidence: ALL_TESTS.map((t) => cite(o.shown?.[t])).filter((q) => q !== null),
    tests,
    issues: s.issues.map((i) => {
      const role = o.roles?.[i.key] ?? 'research';
      return role === 'excluded' ? { key: i.key, role, exclusion_reason: 'Routine' } : { key: i.key, role };
    }),
    questions: verdict === 'needs_answer' ? (o.questions ?? []) : [],
    info_sought: [],
  };
}

export const askExperimentation: QuestionDraft = {
  issue: 'PW-1502', test: 'experimentation',
  text: `In PW-1502 you wrote "${VAGUE}". Which alternatives did you try, and how did you compare them?`,
};

/** What the model says about the case 08 epic as it stands: experimentation is missing */
export const vagueEvaluation = (s: EpicSnapshot) => says(s, 'needs_answer', {
  shown: { permitted_purpose: ['PW-1502', 'Whatever it takes to get under 2 min at 10k stops'], technological: ['PW-1501', 'local search moves, distance matrix is fine'] },
  questions: [askExperimentation],
});

/** What the model says after the answer: all four tests with a quote, two of them from the answer */
export const proofEvaluation = (s: EpicSnapshot) => says(s, 'proof_on_file', {
  shown: {
    permitted_purpose: ['PW-1502', 'Whatever it takes to get under 2 min at 10k stops'],
    technological: ['PW-1501', 'local search moves, distance matrix is fine'],
    uncertainty: ['PW-1502', 'We did not know if any local search could plan 10k stops under 2 min'],
    experimentation: ['PW-1502', 'Parallel local search: 2x faster but worse routes'],
  },
});

/**
 * Core for the tests: the real prompt and verifier; its own models and pause flag, so they can be varied
 * (paused_skips_everything, model_unavailable_uses_fallback). The app uses PRODUCTION_CORE from src/app/evaluateEpic.ts.
 */
export function testCore(): EvalCore {
  return {
    models: { primary: 'model-primary', fallback: null },
    paused: false,
    buildPrompt,
    verifyEvaluation,
  };
}
