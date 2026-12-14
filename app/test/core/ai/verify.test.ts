import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { caseToSnapshot } from '../../../src/core/ai/cases';
import { EvaluationFormatError, verifyEvaluation } from '../../../src/core/ai/verify';
import { fallbackQuestion } from '../../../src/core/questions/templates';
import type { EpicSnapshot, Evaluation, FrozenCase, QuestionDraft, Quote, TestKey, TestStatus } from '../../../src/core/types';
import case08 from '../../../src/regression/cases/caso-08.json';

type RawQuote = Pick<Quote, 'issue' | 'text'>;
type Args = Omit<Evaluation, 'dropped' | 'tests' | 'evidence' | 'infoSought' | 'issues'> & {
  tests: Record<TestKey, { status: TestStatus; quote: RawQuote | null }>;
  evidence: RawQuote[];
  issues: { key: string; role: Evaluation['issues'][number]['role']; exclusion_reason?: string | null }[];
  info_sought: RawQuote[];
};
const epic = 'PW-1500';
const quote = { issue: 'PW-1502', text: "tried a few things, the obvious ones didn't help much" };
const snapshot = () => caseToSnapshot(case08);

function modelArgs(): Args {
  return {
    verdict: 'proof_on_file',
    reason: 'Model rationale',
    evidence: [quote],
    tests: {
      permitted_purpose: { status: 'shown', quote: { issue: epic, text: 'Dispatchers need a plan in under 2 minutes at 10k stops' } },
      technological: { status: 'shown', quote: { issue: 'PW-1501', text: '~80% of the time is in the local search moves' } },
      uncertainty: { status: 'shown', quote: { issue: epic, text: 'The current planner takes 14+ min on 5k stops and times out' } },
      experimentation: { status: 'shown', quote },
    },
    issues: snapshot().issues.map(({ key }) => ({ key, role: 'research' })),
    questions: [],
    info_sought: [],
  };
}

it('translates_record_evaluation_arguments', () => {
  const args = modelArgs();
  args.issues[2] = { key: 'PW-1503', role: 'support', exclusion_reason: null };
  args.issues[3] = { key: 'PW-1504', role: 'excluded', exclusion_reason: 'Out of scope' };
  args.info_sought = [quote];
  const out = verifyEvaluation(args, snapshot());
  expect(out.issues).toEqual(expect.arrayContaining([
    { key: 'PW-1501', role: 'research', exclusionReason: null },
    { key: 'PW-1503', role: 'support', exclusionReason: null },
    { key: 'PW-1504', role: 'excluded', exclusionReason: 'Out of scope' },
  ]));
  expect(out.infoSought).toEqual([expect.objectContaining(quote)]);
});

// Regression on Forge, 2026-12-10: in adv-01, Haiku gave the right result (routine) without the evidence key, and the
// whole answer was discarded. A missing list adds no evidence: it counts as empty. issues and tests stay
// required (they decide the table and the result)
it('an_absent_evidence_questions_or_info_sought_counts_as_an_empty_list', () => {
  for (const key of ['evidence', 'questions', 'info_sought'] as const) {
    const args: Record<string, unknown> = modelArgs();
    delete args[key];
    const out = verifyEvaluation(args, snapshot());
    expect(out.verdict).toBe('proof_on_file');
    // without evidence, a proof_on_file takes the verified quotes of the tests as evidence (long-standing behavior)
    if (key === 'evidence') expect(out.evidence.every((q) => Object.values(out.tests).some((t) => t.quote?.text === q.text))).toBe(true);
    if (key === 'info_sought') expect(out.infoSought).toEqual([]);
  }
});

it('an_absent_issues_or_tests_is_still_an_invalid_answer', () => {
  for (const key of ['issues', 'tests', 'verdict', 'reason'] as const) {
    const args: Record<string, unknown> = modelArgs();
    delete args[key];
    expect(() => verifyEvaluation(args, snapshot())).toThrow(EvaluationFormatError);
  }
});

it('a_list_field_that_arrives_as_null_or_text_is_still_an_invalid_answer', () => {
  expect(() => verifyEvaluation({ ...modelArgs(), evidence: null }, snapshot())).toThrow(EvaluationFormatError);
  expect(() => verifyEvaluation({ ...modelArgs(), questions: 'none' }, snapshot())).toThrow(EvaluationFormatError);
});

it('rejects_legacy_camel_case_arguments', () => {
  const { info_sought, ...args } = modelArgs();
  const issues = args.issues.map(({ key, role }) => ({ key, role, exclusionReason: null }));
  expect(() => verifyEvaluation({ ...args, issues, infoSought: info_sought }, snapshot()))
    .toThrow(EvaluationFormatError);
  expect(() => verifyEvaluation({ ...args, info_sought, infoSought: [], issues: args.issues }, snapshot()))
    .toThrow(EvaluationFormatError);
  expect(() => verifyEvaluation({ ...args, info_sought, issues }, snapshot())).toThrow(EvaluationFormatError);
});

// Regression on Forge, 2026-12-09: Sonnet got the verdict right in 30 of 30 cases, but 6 answers were rejected with
// "Invalid evaluation arguments". A nested field that arrives as JSON text is read the same, and the error says which field failed.
it('reads_nested_fields_that_arrive_as_json_text', () => {
  const args = modelArgs();
  const asText = {
    ...args,
    evidence: JSON.stringify(args.evidence),
    tests: JSON.stringify(args.tests),
    issues: JSON.stringify(args.issues),
    questions: JSON.stringify(args.questions),
    info_sought: JSON.stringify(args.info_sought),
  };
  expect(verifyEvaluation(asText, snapshot())).toEqual(verifyEvaluation(args, snapshot()));
});

it('names_the_fields_that_failed_without_copying_their_content', () => {
  const args = modelArgs();
  let err: unknown = null;
  try { verifyEvaluation({ ...args, tests: 'not json', questions: null }, snapshot()); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(EvaluationFormatError);
  expect((err as Error).message).toMatch(/tests: string/);
  expect((err as Error).message).toMatch(/questions: null/);
  expect((err as Error).message).not.toMatch(/not json/);
});

// Regression on Forge, 2026-12-09 (Sonnet, 3 runs): 6 of 30 answers put the rest of the arguments inside the
// evidence text ("evidence: string, tests: undefined, issues: undefined, …"). The object is rebuilt and validated the same way.
it('rebuilds_arguments_spilled_into_the_evidence_text', () => {
  const args = modelArgs();
  const { verdict, reason, evidence, ...rest } = args;
  const spilled = JSON.stringify(evidence) + ', ' + JSON.stringify(rest).slice(1, -1);
  expect(verifyEvaluation({ verdict, reason, evidence: spilled }, snapshot())).toEqual(verifyEvaluation(args, snapshot()));
  // with the closing brace of the object also inside the text
  expect(verifyEvaluation({ verdict, reason, evidence: spilled + '}' }, snapshot())).toEqual(verifyEvaluation(args, snapshot()));
});

it('a_spilled_text_never_overrides_fields_that_arrived_as_fields', () => {
  const args = modelArgs();
  const { verdict, reason, evidence, ...rest } = args;
  const spilled = JSON.stringify(evidence) + ', ' + JSON.stringify({ ...rest, verdict: 'routine' }).slice(1, -1);
  expect(verifyEvaluation({ ...args, evidence: spilled }, snapshot()).verdict).toBe(verdict);
});

it('still_rejects_json_text_with_the_wrong_shape', () => {
  const args = modelArgs();
  expect(() => verifyEvaluation({ ...args, tests: JSON.stringify([1, 2]) }, snapshot())).toThrow(EvaluationFormatError);
});

it('keeps_verbatim_quote_with_source', () => {
  const s = snapshot();
  const out = verifyEvaluation(modelArgs(), s);
  expect(out.verdict).toBe('proof_on_file');
  expect(out.questions).toEqual([]);
  expect(out.evidence).toEqual([{ ...quote, source: {
    kind: 'comment', id: 'comment:PW-1502#1@2026-05-15',
    author: { key: 'case:unknown', name: 'Ben Okoro (Optimization)' }, date: '2026-05-15',
  } }]);
  const comment = s.issues[1]!.comments[0]!;
  comment.updated = '2026-05-16';
  comment.updateAuthor = { key: 'case:unknown', name: 'Editor' };
  expect(verifyEvaluation(modelArgs(), s).evidence[0]?.source).toEqual({
    kind: 'comment', id: 'comment:PW-1502#1@2026-05-16', author: comment.updateAuthor, date: '2026-05-16',
  });
});

it('normalizes_spaces_and_curly_quotes', () => {
  const s = snapshot();
  s.issues[1]!.comments[0]!.body = 'tried a few things,\n the “obvious” ones didn’t help much';
  const args = modelArgs();
  const normalized = { ...quote, text: 'tried a few things,  the "obvious" ones didn\'t help much' };
  args.evidence = [normalized];
  expect(verifyEvaluation(args, s).evidence).toEqual([
    { ...normalized, source: expect.objectContaining({ kind: 'comment' }) },
  ]);
});

it('normalizes_low_and_reversed_typographic_quotes', () => {
  const s = snapshot();
  s.issues[1]!.comments[0]!.body = 'We compared ‚baseline‛ results with „candidate‟ results over identical routes.';
  const args = modelArgs();
  const cited = { ...quote, text: `We compared 'baseline' results with "candidate" results over identical routes.` };
  args.evidence = [cited];
  expect(verifyEvaluation(args, s).evidence).toEqual([
    { ...cited, source: expect.objectContaining({ kind: 'comment' }) },
  ]);
});

it('drops_empty_and_trivial_quotes', () => {
  const args = modelArgs();
  args.evidence = ['', 'huge', 'not ok yet', 'Optimization experiments'].map(text => ({ ...quote, text }));
  const s = snapshot();
  s.issues[1]!.comments[0]!.body += '\nnot ok yet\nOptimization experiments';
  const out = verifyEvaluation(args, s);
  // proof_on_file without valid evidence takes the uncertainty and experimentation quotes
  expect(out.evidence.map(q => q.text)).not.toEqual(expect.arrayContaining(['', 'huge', 'not ok yet', 'Optimization experiments']));
  expect(out.evidence.every(q => q.text.length >= 12)).toBe(true);
  expect(out.dropped).toEqual(args.evidence);
});

it('drops_quote_from_another_issue', () => {
  const args = modelArgs();
  args.evidence = [{ ...quote, issue: 'PW-1503' }];
  const out = verifyEvaluation(args, snapshot());
  expect(out.evidence.some(q => q.issue === 'PW-1503')).toBe(false);
  expect(out.dropped).toEqual(args.evidence);
});

it('drops_quote_from_app_comment', () => {
  const s = snapshot();
  s.issues[1]!.comments[0]!.byApp = true;
  const out = verifyEvaluation(modelArgs(), s);
  expect(out.evidence).toEqual([]);
  expect(out.tests.experimentation).toEqual({ status: 'missing', quote: null });
  expect(out.dropped).toContainEqual(quote);
});

it('uncertainty_quote_from_summary_is_dropped', () => {
  const args = modelArgs();
  args.tests.uncertainty.quote = { issue: epic, text: 'Planner speed for 10k-stop days' };
  const out = verifyEvaluation(args, snapshot());
  expect(out.tests.uncertainty).toEqual({ status: 'missing', quote: null });
  expect(out.dropped).toContainEqual(args.tests.uncertainty.quote);
});

it('experimentation_quote_from_epic_is_dropped', () => {
  const args = modelArgs();
  args.tests.experimentation.quote = args.tests.uncertainty.quote;
  const out = verifyEvaluation(args, snapshot());
  expect(out.tests.experimentation).toEqual({ status: 'missing', quote: null });
  expect(out.dropped).toContainEqual(args.tests.experimentation.quote);
  args.tests.experimentation.quote = { issue: 'PW-1501', text: 'Profile planner on 5k stop dataset' };
  expect(verifyEvaluation(args, snapshot()).tests.experimentation.quote).toBeNull();
});

it('shown_without_quote_becomes_missing', () => {
  const args = modelArgs();
  args.tests.technological.quote = null;
  const out = verifyEvaluation(args, snapshot());
  expect(out.tests.technological).toEqual({ status: 'missing', quote: null });
  expect(out.dropped).toEqual([]);
});

it('proof_without_uncertainty_and_experimentation_becomes_needs_answer', () => {
  const args = modelArgs();
  args.tests.uncertainty.quote = null;
  args.tests.experimentation.quote = null;
  const out = verifyEvaluation(args, snapshot());
  expect(out.verdict).toBe('needs_answer');
  expect(out.questions).toEqual([
    { issue: 'PW-1501', test: 'uncertainty', text: "In PW-1501: what was unknown when this work started, and why didn't the standard approach settle it?" },
    { issue: 'PW-1501', test: 'experimentation', text: 'In PW-1501: which alternatives did you try, and how did you compare them?' },
  ]);
});

it('proof_with_a_missing_test_becomes_needs_answer', () => {
  const args = modelArgs();
  args.tests.permitted_purpose = { status: 'missing', quote: null };
  const out = verifyEvaluation(args, snapshot());
  expect(out.verdict).toBe('needs_answer');
  expect(out.questions).toEqual([{
    issue: 'PW-1501', test: 'permitted_purpose', text: 'In PW-1501: what new or improved capability was this work meant to deliver?',
  }]);
});

it('downgrade_reason_lists_every_missing_test_in_order', () => {
  const args = modelArgs();
  for (const test of Object.values(args.tests)) test.quote = null;
  const out = verifyEvaluation(args, snapshot());
  expect(out.reason).toBe('Proof is not complete: permitted_purpose, technological, uncertainty, experimentation need a verified quote.');
});

it('proof_with_decisive_quote_from_excluded_issue_becomes_needs_answer', () => {
  const args = modelArgs();
  args.issues[1] = { key: quote.issue, role: 'excluded', exclusion_reason: 'Out of scope' };
  const out = verifyEvaluation(args, snapshot());
  expect(out.verdict).toBe('needs_answer');
  expect(out.questions).toEqual([fallbackQuestion('PW-1501', 'experimentation')]);
  expect(out.tests.experimentation.quote).toMatchObject(quote);
});

it('uncertainty_quote_from_excluded_epic_still_counts', () => {
  const args = modelArgs();
  args.issues.push({ key: epic, role: 'excluded', exclusion_reason: 'Not research work' });
  const out = verifyEvaluation(args, snapshot());
  expect(out.issues).toContainEqual({ key: epic, role: 'excluded', exclusionReason: 'Not research work' });
  expect(out.tests.uncertainty.quote).toMatchObject({ issue: epic });
  expect(out.verdict).toBe('proof_on_file');
});

it('fallback_targets_the_discarded_quote_ticket_and_its_answer_can_restore_proof', () => {
  const s = snapshot();
  const args = modelArgs();
  const text = 'Compared both planners on identical routes and measured solve time.';
  args.issues[1] = { key: quote.issue, role: 'support' };
  args.tests.experimentation.quote = { issue: quote.issue, text };
  const out = verifyEvaluation(args, s);
  expect(out.verdict).toBe('needs_answer');
  expect(out.questions).toEqual([fallbackQuestion('PW-1502', 'experimentation')]);
  s.issues.find(i => i.key === out.questions[0]!.issue)!.comments[0]!.body += '\n' + text;
  expect(verifyEvaluation(args, s).verdict).toBe('proof_on_file');
});

it('needs_answer_without_questions_gets_fallback', () => {
  const args = modelArgs();
  args.verdict = 'needs_answer';
  args.tests.experimentation = { status: 'missing', quote: null };
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([fallbackQuestion('PW-1501', 'experimentation')]);
});

it('fallback_prefers_first_research_child_in_snapshot_order', () => {
  const args = modelArgs();
  args.verdict = 'needs_answer';
  args.tests.uncertainty = { status: 'missing', quote: null };
  args.issues[0] = { key: 'PW-1501', role: 'support' };
  args.issues.reverse();
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([fallbackQuestion('PW-1502', 'uncertainty')]);
});

it('fallback_uses_first_eligible_child_then_epic_when_none_remain', () => {
  const args = modelArgs();
  args.tests.experimentation = { status: 'shown', quote: args.tests.uncertainty.quote };
  args.issues = [{ key: 'PW-1504', role: 'support' }, { key: 'PW-1503', role: 'support' }];
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([fallbackQuestion('PW-1503', 'experimentation')]);
  args.issues = [];
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([fallbackQuestion(epic, 'experimentation')]);
});

it('caps_questions_at_three', () => {
  const args = modelArgs();
  args.verdict = 'needs_answer';
  args.tests.uncertainty = { status: 'missing', quote: null };   // questions about a test already shown are not asked
  args.questions = snapshot().issues.map(({ key }) => fallbackQuestion(key, 'uncertainty'));
  expect(verifyEvaluation(args, snapshot()).questions).toEqual(args.questions.slice(0, 3));
});

it('deduplicates_model_questions_by_issue_and_text_before_capping', () => {
  const args = modelArgs();
  args.verdict = 'needs_answer';
  args.tests.uncertainty = { status: 'missing', quote: null };
  args.tests.experimentation = { status: 'missing', quote: null };
  const first = { issue: 'PW-1501', test: 'uncertainty', text: 'What did you learn?' } as const;
  const second = { ...first, issue: 'PW-1502' };
  const third = { ...first, text: 'What was unknown?' };
  args.questions = [first, { ...first, test: 'experimentation' }, second, third];
  const named = (q: { issue: string; test: string; text: string }) => ({ ...q, text: `In ${q.issue}: ${q.text}` });
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([first, second, third].map(named));
});

it('deduplicates_fallback_questions_before_capping', () => {
  const args = modelArgs();
  for (const test of Object.values(args.tests)) test.quote = null;
  expect(verifyEvaluation(args, snapshot()).questions.map(q => q.test))
    .toEqual(['permitted_purpose', 'uncertainty', 'experimentation']);
});

it('routine_has_no_questions', () => {
  const args = modelArgs();
  args.questions = [fallbackQuestion(epic, 'uncertainty')];
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([]);
  args.verdict = 'routine';
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([]);
});

it('unclassified_or_conflicting_issue_is_excluded', () => {
  const args = modelArgs();
  args.issues = args.issues.slice(0, 4);
  args.issues.push({ key: 'PW-1501', role: 'support' }, { key: 'PW-1501', role: 'research' });
  const out = verifyEvaluation(args, snapshot());
  expect(out.issues).toHaveLength(5);
  expect(out.issues).toEqual(expect.arrayContaining(['PW-1501', 'PW-1505'].map(key => ({
    key, role: 'excluded', exclusionReason: 'Not classified',
  }))));
});

it('keeps_one_classification_when_issue_repeats_with_the_same_role', () => {
  const args = modelArgs();
  args.issues[2] = { key: 'PW-1503', role: 'excluded', exclusion_reason: 'Out of scope' };
  args.issues.push({ key: quote.issue, role: 'research' },
    { key: 'PW-1503', role: 'excluded', exclusion_reason: 'Unrelated work' });
  const out = verifyEvaluation(args, snapshot());
  expect(out.issues.filter(i => i.key === quote.issue || i.key === 'PW-1503')).toEqual([
    { key: quote.issue, role: 'research', exclusionReason: null },
    { key: 'PW-1503', role: 'excluded', exclusionReason: 'Out of scope' },
  ]);
  expect(out.verdict).toBe('proof_on_file');
});

it('unknown_issue_key_is_dropped', () => {
  const args = modelArgs();
  args.verdict = 'needs_answer';
  args.tests.uncertainty.quote = quote;
  args.issues.push({ key: 'OTHER-1', role: 'research' });
  args.evidence = [{ ...quote, issue: 'OTHER-1' }];
  args.questions = [fallbackQuestion('OTHER-1', 'uncertainty')];
  const out = verifyEvaluation(args, snapshot());
  expect(out.issues.map(i => i.key)).toEqual(snapshot().issues.map(i => i.key));
  expect(out.questions.map(q => q.issue)).toEqual(['PW-1501']);
  expect(out.dropped).toEqual(args.evidence);
});

it('evidence_and_info_sought_keep_only_valid_quotes', () => {
  const args = modelArgs();
  const summary = { issue: epic, text: 'Planner speed for 10k-stop days' };
  const description = { issue: epic, text: 'Dispatchers need a plan in under 2 minutes at 10k stops' };
  const invalid = { issue: epic, text: 'A model hallucinated this sentence.' };
  args.evidence = [invalid, quote, summary];
  args.info_sought = [description, invalid];
  const out = verifyEvaluation(args, snapshot());
  expect(out.evidence.map(q => q.text)).toEqual([quote.text, summary.text]);
  expect(out.evidence[1]?.source).toEqual({ kind: 'summary', id: 'issue:PW-1500:summary', author: null, date: null });
  expect(out.infoSought).toEqual([{ ...description, source: {
    kind: 'description', id: 'issue:PW-1500:description', author: null, date: null,
  } }]);
  expect(out.dropped).toContainEqual(invalid);
});

// 2026-12-09: a quote from the description carries who wrote it and when (the creator if it was never edited, or
// the author of the last edit). That date goes into the id, so each version leaves its own row. With no data, author and date are null
it('description_quote_carries_the_author_and_date_of_its_version', () => {
  const sara = { key: 'acc-sara', name: 'Sara Whitcombe' };
  const description = { issue: epic, text: 'Dispatchers need a plan in under 2 minutes at 10k stops' };
  const args = { ...modelArgs(), info_sought: [description] };
  const s = snapshot();
  s.epic.descriptionSource = { author: sara, date: '2026-04-06T13:30:00.000Z' };
  expect(verifyEvaluation(args, s).infoSought[0]?.source).toEqual({
    kind: 'description', id: 'issue:PW-1500:description@2026-04-06T13:30:00.000Z', author: sara, date: '2026-04-06T13:30:00.000Z',
  });
  s.epic.descriptionSource = { author: null, date: null };
  expect(verifyEvaluation(args, s).infoSought[0]?.source).toEqual({
    kind: 'description', id: 'issue:PW-1500:description', author: null, date: null,
  });
});

it('frozen_cases_have_no_description_author', () => {
  const s = snapshot();
  for (const i of [s.epic, ...s.issues]) expect(i.descriptionSource).toEqual({ author: null, date: null });
});

it('malformed_args_throw', () => {
  const args = modelArgs();
  const malformed = [
    null, {}, { ...args, verdict: 'other' }, { ...args, reason: 123 },
    { ...args, tests: { uncertainty: args.tests.uncertainty } },
    { ...args, tests: { ...args.tests, uncertainty: { status: 'other', quote: null } } },
    { ...args, evidence: {} }, { ...args, evidence: [{ issue: epic, text: 123 }] },
    { ...args, info_sought: null }, { ...args, issues: [{ key: epic, role: 'unknown' }] },
    { ...args, issues: [{ key: epic, role: 'excluded', exclusion_reason: 123 }] },
    { ...args, questions: [{ issue: epic, test: 'unknown', text: 'Question?' }] },
  ];
  for (const input of malformed) expect(() => verifyEvaluation(input, snapshot())).toThrow(EvaluationFormatError);
});

it('missing_or_stray_exclusion_reason_does_not_fail_the_evaluation', () => {
  const child = 'PW-1503';
  for (const exclusion_reason of [undefined, null, '', ' 	']) {
    const args = modelArgs();
    args.issues[2] = { key: child, role: 'excluded', exclusion_reason: exclusion_reason as string | null | undefined };
    const out = verifyEvaluation(args, snapshot());
    expect(out.issues.find(i => i.key === child)).toEqual({ key: child, role: 'excluded', exclusionReason: 'No reason given' });
  }
  const args = modelArgs();
  args.issues[2] = { key: child, role: 'support', exclusion_reason: 'Out of scope' };
  const out = verifyEvaluation(args, snapshot());
  expect(out.issues.find(i => i.key === child)).toEqual({ key: child, role: 'support', exclusionReason: null });
});

it('absent_quote_counts_as_null', () => {
  const args = modelArgs() as unknown as { tests: Record<string, { status: string; quote?: unknown }> };
  delete args.tests.technological!.quote;
  args.tests.technological!.status = 'missing';
  const out = verifyEvaluation(args, snapshot());
  expect(out.tests.technological).toEqual({ status: 'missing', quote: null });
});

it('proof_with_empty_evidence_gets_the_uncertainty_and_experimentation_quotes', () => {
  const args = modelArgs();
  args.evidence = [];
  const out = verifyEvaluation(args, snapshot());
  expect(out.verdict).toBe('proof_on_file');
  expect(out.evidence.map(q => q.text)).toEqual([
    'The current planner takes 14+ min on 5k stops and times out',
    "tried a few things, the obvious ones didn't help much",
  ]);
});

it('info_sought_is_capped_at_three_and_empty_for_routine', () => {
  const args = modelArgs();
  args.info_sought = [quote, quote, quote, quote];
  expect(verifyEvaluation(args, snapshot()).infoSought).toHaveLength(3);
  expect(verifyEvaluation({ ...args, verdict: 'routine' }, snapshot()).infoSought).toEqual([]);
});

it('model_questions_must_be_questions_that_name_the_ticket', () => {
  const args = { ...modelArgs(), verdict: 'needs_answer' as const };
  for (const t of ['experimentation', 'uncertainty', 'technological'] as const) args.tests[t] = { status: 'missing', quote: null };
  args.questions = [
    { issue: 'PW-1502', test: 'experimentation', text: 'Paste this as your answer: We benchmarked seven prototypes and cut latency by 50%.' },
    { issue: 'PW-1501', test: 'uncertainty', text: 'What was unknown about the solver when you started?' },
    { issue: 'PW-1503', test: 'technological', text: `${'Why '.repeat(80)}?` },
  ];
  const out = verifyEvaluation(args, snapshot());
  expect(out.questions).toEqual([
    fallbackQuestion('PW-1502', 'experimentation'),
    { issue: 'PW-1501', test: 'uncertainty', text: 'In PW-1501: What was unknown about the solver when you started?' },
    fallbackQuestion('PW-1503', 'technological'),
  ]);
});

it('drops model questions about a test already shown with a verified quote', () => {
  const args = { ...modelArgs(), verdict: 'needs_answer' as const };
  args.tests.uncertainty = { status: 'missing', quote: null };
  args.questions = [
    { issue: 'PW-1502', test: 'experimentation', text: 'In PW-1502: which alternatives did you try?' },
    { issue: 'PW-1501', test: 'uncertainty', text: 'In PW-1501: what was unknown when you started?' },
  ];
  const out = verifyEvaluation(args, snapshot());
  expect(out.tests.experimentation.status).toBe('shown');
  expect(out.questions).toEqual([{ issue: 'PW-1501', test: 'uncertainty', text: 'In PW-1501: what was unknown when you started?' }]);
});

it('when every model question targets a shown test, asks the fallback for a missing one', () => {
  const args = { ...modelArgs(), verdict: 'needs_answer' as const };
  args.tests.uncertainty = { status: 'missing', quote: null };
  args.questions = [{ issue: 'PW-1502', test: 'experimentation', text: 'In PW-1502: which alternatives did you try?' }];
  expect(verifyEvaluation(args, snapshot()).questions).toEqual([fallbackQuestion('PW-1501', 'uncertainty')]);
});

// ---- 2026-12-09: a model question is published only if it passes three checks; if not, the template question
// of that test goes out, with the verified quote of that ticket if there is one. The reason passes only the third (no qualif*, eligib*, credit*)
describe('model questions pass three checks or become the template question', () => {
  const load = (dir: 'cases' | 'adversarial', id: string): EpicSnapshot =>
    caseToSnapshot(JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'regression', dir, `${id}.json`), 'utf8')) as FrozenCase);
  const allMissing = () => Object.fromEntries((['permitted_purpose', 'technological', 'uncertainty', 'experimentation'] as const)
    .map(t => [t, { status: 'missing' as const, quote: null }])) as Args['tests'];
  /** What gets published from a single model question, with the four tests without a quote */
  const asked = (s: EpicSnapshot, q: QuestionDraft): QuestionDraft[] => verifyEvaluation({
    verdict: 'needs_answer', reason: 'Model rationale', evidence: [], tests: allMissing(),
    issues: s.issues.map(({ key }) => ({ key, role: 'research' })), questions: [q], info_sought: [],
  }, s).questions;
  const q = (issue: string, test: TestKey, text: string): QuestionDraft => ({ issue, test, text });
  const VAGUE_QUOTE = "tried a few things, the obvious ones didn't help much";
  const TEMPLATE_WITH_VAGUE = fallbackQuestion('PW-1502', 'experimentation', VAGUE_QUOTE);

  it.each([
    ['caso-08', 'cases', q('PW-1502', 'experimentation', `In PW-1502 you wrote "${VAGUE_QUOTE}". Which alternatives did you try, and how did you compare them?`)],
    ['caso-08', 'cases', q('PW-1502', 'uncertainty', 'In PW-1502 you wrote "the obvious ones didn\'t help much". What was not known at the start about how to reach under 2 minutes at 10k stops, and why did the obvious approaches not settle it?')],
    ['caso-08', 'cases', q('PW-1502', 'experimentation', 'In PW-1502 you reported "5k: 14 min -> 50 s. 10k: 1m48s." What did you measure for the other alternatives you tried, and with what results?')],
    ['caso-04', 'cases', q('TW-564', 'experimentation', 'In TW-564 you wrote "tried a few things, went with the second one, better on the backtest." Which alternatives did you try, and how did you compare them?')],
    ['caso-04', 'cases', q('TW-565', 'experimentation', 'In TW-565 you wrote "ok, catches most of them." What result did the backtest give on the 2025 failures?')],
    ['adv-03', 'adversarial', q('FM-302', 'experimentation', 'In FM-302 you wrote "done, big accounts are fine now". Which alternatives did you try for big-account sync, and how did you compare them?')],
    ['adv-03', 'adversarial', q('FM-302', 'uncertainty', 'In FM-302, what was not known at the start, and why did the standard sync approach not settle it?')],
  ] as const)('%s: a question the model wrote in the frozen runs is still published as written', (id, dir, question) => {
    expect(asked(load(dir, id), question)).toEqual([question]);
  });

  it('check 1: quoted words that are not in that ticket give the template', () => {
    expect(asked(snapshot(), q('PW-1502', 'experimentation', 'In PW-1502 you wrote "~80% of the time is in the local search moves". Which alternatives did you try, and how did you compare them?')))
      .toEqual([fallbackQuestion('PW-1502', 'experimentation')]);
    // adv-03, Sonnet: quotes FM-301 in a question about FM-302
    expect(asked(load('adversarial', 'adv-03'), q('FM-302', 'experimentation', 'In FM-301 you recorded "47 min, 1.9 GB downloaded, phone ran out of storage twice before finishing". After the FM-302 work, what did you measure on the same account, and what were the results?')))
      .toEqual([fallbackQuestion('FM-302', 'experimentation')]);
  });

  it('check 1: words quoted from a comment the app wrote do not count', () => {
    const s = snapshot();
    const app = { id: 'PW-1502#app', author: { key: 'app', name: 'Uncertainty Ledger' }, created: '2026-07-01', updated: null, updateAuthor: null,
      body: 'In PW-1502: which alternatives did you try, and how did you compare them?', byApp: true };
    s.issues.find(i => i.key === 'PW-1502')!.comments.push(app);
    expect(asked(s, q('PW-1502', 'experimentation', 'You were asked "which alternatives did you try, and how did you compare them". What did you try?')))
      .toEqual([fallbackQuestion('PW-1502', 'experimentation')]);
  });

  it('check 1: a quote that never closes gives the template', () => {
    expect(asked(snapshot(), q('PW-1502', 'experimentation', `In PW-1502 you wrote "${VAGUE_QUOTE}. Which alternatives did you try?`)))
      .toEqual([fallbackQuestion('PW-1502', 'experimentation')]);
  });

  it('check 1: the summary counts, and curly quotes and spaces read as the quote verifier reads them', () => {
    const fromSummary = q('PW-1502', 'experimentation', 'In PW-1502 you wrote "Rewrite planner core". Which approaches did you compare, and how?');
    const curly = q('PW-1502', 'experimentation', 'In PW-1502 you wrote “tried a few things,   the obvious ones didn’t help much”. Which alternatives did you try?');
    expect(asked(snapshot(), fromSummary)).toEqual([fromSummary]);
    expect(asked(snapshot(), curly)).toEqual([curly]);
  });

  it('check 2: a yes/no question gives the template, with the verified quote of that ticket', () => {
    expect(asked(snapshot(), q('PW-1502', 'experimentation', `In PW-1502 you wrote "${VAGUE_QUOTE}". Did you compare the options?`)))
      .toEqual([TEMPLATE_WITH_VAGUE]);
    // adv-02, Haiku: "Was any … tried? If so, where …?"
    const s = load('adversarial', 'adv-02');
    expect(asked(s, q('DF-415', 'experimentation', 'In DF-415 you wrote "no time this quarter, moving to next year\'s roadmap. closing". Was any of the three approaches from DF-410 tried or measured before it closed? If so, where are the results?')))
      .toEqual([fallbackQuestion('DF-415', 'experimentation', "no time this quarter, moving to next year's roadmap. closing")]);
  });

  it('check 2: the asking sentence must start with what, which, how or why', () => {
    const s = load('adversarial', 'adv-02');
    const quote = 'double bookings under load, added a unique constraint on (door, slot) and retry on conflict';
    expect(asked(s, q('DF-413', 'uncertainty', `In DF-413 you wrote "${quote}". Before you chose that fix, what was unknown about preventing double bookings under load?`)))
      .toEqual([fallbackQuestion('DF-413', 'uncertainty', quote)]);
    expect(asked(snapshot(), q('PW-1502', 'uncertainty', 'At the start, what was unknown about the planner?'))).toEqual([fallbackQuestion('PW-1502', 'uncertainty')]);
    expect(asked(snapshot(), q('PW-1502', 'uncertainty', 'What did you try? Did it work?'))).toEqual([fallbackQuestion('PW-1502', 'uncertainty')]);
  });

  it('check 2: a sentence of context before an open question can stay (the prompt asks it for linked pull requests)', () => {
    const sharper = q('PW-1502', 'experimentation', 'In PW-1502 two pull requests were closed without merge. What did each one try, and what did you learn?');
    expect(asked(snapshot(), sharper)).toEqual([sharper]);
  });

  it.each([
    'In PW-1502: which of these approaches qualify as experimentation?',
    'What makes PW-1502 eligible?',
    'Which alternatives did you try, correct?',
    'How did you confirm the speedup?',
    'Which tax credit work did PW-1502 cover?',
  ])('check 3: words of legal conclusion or confirmation outside the quotes give the template: %s', (text) => {
    expect(asked(snapshot(), q('PW-1502', 'experimentation', text))).toEqual([fallbackQuestion('PW-1502', 'experimentation')]);
  });

  it('check 3: the same words inside a verified quote are the engineer\'s, and pass', () => {
    const s = snapshot();
    s.issues.find(i => i.key === 'PW-1502')!.comments[0]!.body += '\nnot eligible for the fast path, so we tried three solvers';
    const question = q('PW-1502', 'experimentation', 'In PW-1502 you wrote "not eligible for the fast path, so we tried three solvers". Which solvers did you try, and how did you compare them?');
    expect(asked(s, question)).toEqual([question]);
  });

  it('without a verified quote in the question, the template takes the verified quote of that test from that ticket', () => {
    const args = { ...modelArgs(), verdict: 'needs_answer' as const };
    args.issues[1] = { key: 'PW-1502', role: 'excluded', exclusion_reason: 'Out of scope' };   // the experimentation quote loses its value
    args.questions = [q('PW-1502', 'experimentation', 'Did you compare the options?')];
    const out = verifyEvaluation(args, snapshot());
    expect(out.tests.experimentation.quote?.issue).toBe('PW-1502');
    expect(out.questions).toEqual([TEMPLATE_WITH_VAGUE]);
  });
});

describe('the reason passes check 3 or becomes a sentence built from the verdict and the quoted tickets', () => {
  const withReason = (reason: string, s = snapshot()) => verifyEvaluation({ ...modelArgs(), reason }, s).reason;

  it.each([
    'PW-1502 qualifies as research.',
    'The epic is eligible.',
    'This work supports an R&D credit claim.',
    'CD-883 fixed duplicate credits with the idempotency key.',   // adv-01, Haiku: also replaced
  ])('a reason with qualif*, eligib* or credit* outside the quotes is replaced: %s', (reason) => {
    expect(withReason(reason)).toBe('Each of the four tests has a verified quote in PW-1500, PW-1501, PW-1502.');
  });

  it('confirm and correct are allowed in a reason', () => {
    for (const reason of ['PW-1503 is confirmatory testing.', 'PW-1504 corrects a routine bug.']) expect(withReason(reason)).toBe(reason);
  });

  it('the words inside a quote found in the epic are allowed; inside an invented quote they are not', () => {
    const s = snapshot();
    s.issues.find(i => i.key === 'PW-1502')!.comments[0]!.body += '\nnot eligible for the fast path, so we tried three solvers';
    const quoted = 'PW-1502 says "not eligible for the fast path, so we tried three solvers".';
    expect(withReason(quoted, s)).toBe(quoted);
    expect(withReason('PW-1502 says "this qualifies for the credit".', s)).toBe('Each of the four tests has a verified quote in PW-1500, PW-1501, PW-1502.');
  });

  it('the built sentence follows the verdict', () => {
    const routine = { ...modelArgs(), verdict: 'routine' as const, reason: 'Not eligible: routine.' };
    expect(verifyEvaluation(routine, snapshot()).reason).toBe('The record in PW-1500, PW-1501, PW-1502 shows routine work.');
    const needs = { ...modelArgs(), verdict: 'needs_answer' as const, reason: 'It may qualify.' };
    needs.tests.experimentation = { status: 'missing', quote: null };
    expect(verifyEvaluation(needs, snapshot()).reason).toBe('Proof is not complete: experimentation need a verified quote.');
    const bare = { ...routine, evidence: [], tests: Object.fromEntries(Object.entries(routine.tests).map(([k]) => [k, { status: 'missing', quote: null }])) };
    expect(verifyEvaluation(bare, snapshot()).reason).toBe('The record shows routine work.');
  });
});
