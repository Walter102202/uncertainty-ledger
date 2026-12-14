import type { ToolSchema } from '@forge/llm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { caseToSnapshot } from '../../../src/core/ai/cases';
import { EVALUATION_TOOL } from '../../../src/core/ai/tool';
import { verifyEvaluation } from '../../../src/core/ai/verify';
import type { FrozenCase } from '../../../src/core/types';

// If the shape stops being the one @forge/llm asks for, this does not compile (npm run typecheck)
const asForge: ToolSchema = EVALUATION_TOOL;

type Schema = { type?: unknown; enum?: string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; anyOf?: Schema[] };
const params = EVALUATION_TOOL.function.parameters as unknown as Schema;
const prop = (s: Schema, k: string): Schema => s.properties![k]!;

describe('EVALUATION_TOOL', () => {
  it('is the record_evaluation function with the @forge/llm shape', () => {
    expect(asForge.type).toBe('function');
    expect(asForge.function.name).toBe('record_evaluation');
    expect(asForge.function.description.length).toBeGreaterThan(20);
  });

  it('asks for the contract fields, in snake_case', () => {
    expect([...params.required!].sort()).toEqual(['evidence', 'info_sought', 'issues', 'questions', 'reason', 'tests', 'verdict']);
    expect(Object.keys(params.properties!).sort()).toEqual(['evidence', 'info_sought', 'issues', 'questions', 'reason', 'tests', 'verdict']);
  });

  it('the results, statuses and roles are the ones in the contract', () => {
    expect(prop(params, 'verdict').enum).toEqual(['proof_on_file', 'routine', 'needs_answer']);
    const tests = prop(params, 'tests');
    expect([...tests.required!].sort()).toEqual(['experimentation', 'permitted_purpose', 'technological', 'uncertainty']);
    for (const k of tests.required!) {
      const t = prop(tests, k);
      expect(prop(t, 'status').enum).toEqual(['shown', 'missing', 'not_applicable']);
      expect([...t.required!].sort()).toEqual(['quote', 'status']);
    }
    const issue = prop(params, 'issues').items!;
    expect(Object.keys(issue.properties!).sort()).toEqual(['exclusion_reason', 'key', 'role']);
    expect([...issue.required!].sort()).toEqual(['exclusion_reason', 'key', 'role']);
    expect(prop(issue, 'role').enum).toEqual(['research', 'support', 'excluded']);
    const question = prop(params, 'questions').items!;
    expect([...question.required!].sort()).toEqual(['issue', 'test', 'text']);
    expect(prop(question, 'test').enum).toEqual(['permitted_purpose', 'technological', 'uncertainty', 'experimentation']);
  });

  it('each quote is { issue, text }, without source; the quote of a test may be null', () => {
    for (const list of ['evidence', 'info_sought']) {
      const q = prop(params, list).items!;
      expect(Object.keys(q.properties!).sort()).toEqual(['issue', 'text']);
      expect([...q.required!].sort()).toEqual(['issue', 'text']);
    }
    const quote = prop(prop(prop(params, 'tests'), 'uncertainty'), 'quote');
    expect(quote.anyOf!.map((s) => s.type)).toEqual(['object', 'null']);
    expect(Object.keys(quote.anyOf![0]!.properties!).sort()).toEqual(['issue', 'text']);
  });
});

describe('EVALUATION_TOOL and the verifier', () => {
  // Hand-written arguments with the keys the function declares, for case 08 (needs_answer).
  const args = {
    issues: [
      { key: 'PW-1501', role: 'support', exclusion_reason: null },
      { key: 'PW-1502', role: 'research', exclusion_reason: null },
      { key: 'PW-1503', role: 'excluded', exclusion_reason: 'Confirmatory testing' },
      { key: 'PW-1504', role: 'excluded', exclusion_reason: 'Bug fix' },
      { key: 'PW-1505', role: 'excluded', exclusion_reason: 'Rollout' },
    ],
    tests: {
      permitted_purpose: { status: 'shown', quote: { issue: 'PW-1500', text: 'Dispatchers need a plan in under 2 minutes at 10k stops' } },
      technological: { status: 'shown', quote: { issue: 'PW-1501', text: '~80% of the time is in the local search moves' } },
      uncertainty: { status: 'missing', quote: null },
      experimentation: { status: 'missing', quote: null },
    },
    evidence: [{ issue: 'PW-1502', text: "tried a few things, the obvious ones didn't help much" }],
    reason: 'PW-1502 shows a hard performance target but not what was unknown or which alternatives were compared.',
    verdict: 'needs_answer',
    questions: [{ issue: 'PW-1502', test: 'experimentation', text: 'In PW-1502 you wrote "tried a few things". Which alternatives did you try, and how did you compare them?' }],
    info_sought: [],
  };

  it('the example keys are the ones the function declares', () => {
    expect(Object.keys(args).sort()).toEqual(Object.keys(params.properties!).sort());
    expect(Object.keys(args.issues[0]!).sort()).toEqual(Object.keys(prop(params, 'issues').items!.properties!).sort());
  });

  it('verifyEvaluation accepts those arguments without throwing and keeps the quotes', () => {
    const s = caseToSnapshot(JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'regression', 'cases', 'caso-08.json'), 'utf8')) as FrozenCase);
    const e = verifyEvaluation(args, s);
    expect(e.verdict).toBe('needs_answer');
    expect(e.dropped).toEqual([]);
    expect(e.evidence).toHaveLength(1);
    expect(e.issues.find((i) => i.key === 'PW-1503')!.exclusionReason).toBe('Confirmatory testing');
  });
});
