// Round trip between the function and the verifier: every answer the runners gave in the precheck
// (the saved outputs of the 2026-12-08 prompt check, one folder per run) matches the EVALUATION_TOOL schema, verifyEvaluation
// accepts it without throwing, and the verified result is the expected one (the answer sheet of the frozen cases or what is
// accepted in the adversarial ones). If the function and the verifier stop matching, this fails.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { caseToSnapshot } from '../../../src/core/ai/cases';
import { toSheetVerdict } from '../../../src/core/ai/map';
import { EVALUATION_TOOL } from '../../../src/core/ai/tool';
import { verifyEvaluation } from '../../../src/core/ai/verify';
import type { FrozenCase, Verdict } from '../../../src/core/types';

const app = join(__dirname, '..', '..', '..');
// The model outputs of the two precheck runs of 2026-12-08 (prompt v2), one JSON per case and model.
const PRECHECK = join(__dirname, 'fixtures', 'precheck-v2');
const RUNS = ['corrida-2', 'corrida-3'];
// Outputs the runner wrote with broken JSON (not caused by the function or the verifier): they count as a failure in
// the precheck, and here it is only checked that they are still broken. The rerun is saved with that run.
const BROKEN_JSON = ['corrida-3/haiku/adv-01'];
const sheet = JSON.parse(readFileSync(join(app, 'src', 'regression', 'sheet.json'), 'utf8')) as Record<string, string>;
const accepted = JSON.parse(readFileSync(join(app, 'src', 'regression', 'adversarial', 'expected.json'), 'utf8')) as Record<string, Verdict[]>;
const isExpected = (id: string, v: Verdict) => (id.startsWith('adv-') ? accepted[id]!.includes(v) : toSheetVerdict(v) === sheet[id]);

/** What the function schema uses: type (also as a list), enum, properties, required, additionalProperties, items, maxItems, anyOf */
interface Schema {
  type?: string | string[]; enum?: unknown[]; properties?: Record<string, Schema>; required?: string[];
  additionalProperties?: boolean; items?: Schema; maxItems?: number; anyOf?: Schema[];
}
const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
function validate(s: Schema, v: unknown, at = '$'): string[] {
  if (s.anyOf) return s.anyOf.some((o) => validate(o, v, at).length === 0) ? [] : [`${at}: matches none of the options`];
  const errors: string[] = [];
  if (s.type !== undefined && ![s.type].flat().includes(typeOf(v))) return [`${at}: expected ${String(s.type)}, got ${typeOf(v)}`];
  if (s.enum && !s.enum.includes(v)) errors.push(`${at}: ${JSON.stringify(v)} is not in ${JSON.stringify(s.enum)}`);
  if (typeOf(v) === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of s.required ?? []) if (!(k in o)) errors.push(`${at}.${k}: missing`);
    for (const [k, x] of Object.entries(o)) {
      const p = s.properties?.[k];
      if (p) errors.push(...validate(p, x, `${at}.${k}`));
      else if (s.additionalProperties === false) errors.push(`${at}.${k}: not in the schema`);
    }
  }
  if (Array.isArray(v)) {
    if (s.maxItems !== undefined && v.length > s.maxItems) errors.push(`${at}: more than ${s.maxItems}`);
    if (s.items) v.forEach((x, i) => errors.push(...validate(s.items!, x, `${at}[${i}]`)));
  }
  return errors;
}

const params = EVALUATION_TOOL.function.parameters as unknown as Schema;
const snapshot = (id: string) => {
  const dir = id.startsWith('adv-') ? 'adversarial' : 'cases';
  return caseToSnapshot(JSON.parse(readFileSync(join(app, 'src', 'regression', dir, `${id}.json`), 'utf8')) as FrozenCase);
};
const answers = RUNS.flatMap((run) => {
  const dir = join(PRECHECK, run, 'salidas');
  return readdirSync(dir).flatMap((model) =>
    readdirSync(join(dir, model))
      .filter((f) => !BROKEN_JSON.includes(`${run}/${model}/${f.replace('.json', '')}`))
      .map((f) => ({
        run, model, id: f.replace('.json', ''),
        args: JSON.parse(readFileSync(join(dir, model, f), 'utf8')) as Record<string, unknown>,
      })));
});

describe('round trip: EVALUATION_TOOL and verifyEvaluation', () => {
  it('all 26 answers of each run are there (except the broken JSON ones), with the three results', () => {
    expect(answers).toHaveLength(26 * RUNS.length - BROKEN_JSON.length);
    for (const b of BROKEN_JSON) {
      const [run, model, id] = b.split('/') as [string, string, string];
      expect(() => JSON.parse(readFileSync(join(PRECHECK, run, 'salidas', model, `${id}.json`), 'utf8'))).toThrow();
    }
    expect(new Set(answers.map((a) => a.args['verdict']))).toEqual(new Set(['proof_on_file', 'routine', 'needs_answer']));
  });

  it.each(answers.map((a) => [`${a.run}/${a.model}/${a.id}`, a] as const))('%s matches the schema, the verifier accepts it and gives the expected result', (_, a) => {
    expect(validate(params, a.args)).toEqual([]);
    const e = verifyEvaluation(a.args, snapshot(a.id));
    expect(isExpected(a.id, e.verdict), `${a.id}: ${e.verdict}`).toBe(true);
  });

  it('the old camelCase shape does not match the schema and the verifier rejects it', () => {
    const a = answers.find((x) => x.id === 'caso-08' && x.run === 'corrida-2')!.args;
    const { info_sought, issues, ...rest } = a as { info_sought: unknown; issues: { key: string; role: string; exclusion_reason: string | null }[] };
    const camel = { ...rest, infoSought: info_sought, issues: issues.map(({ exclusion_reason, ...i }) => ({ ...i, exclusionReason: exclusion_reason })) };
    expect(validate(params, camel)).toEqual(expect.arrayContaining(['$.info_sought: missing', '$.infoSought: not in the schema']));
    expect(() => verifyEvaluation(camel, snapshot('caso-08'))).toThrow();
  });
});
