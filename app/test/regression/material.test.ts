// What the regression runs: the cases of each suite with their expected result, the original prompt
// built the same way as on 2026-12-06, and the verdict read with the same rule as the original scoring script.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FrozenCase } from '../../src/core/types';
import { caseToSnapshot } from '../../src/core/ai/cases';
import { sampleRegressionCases } from '../../src/core/sample/expectations';
import { ORIGINAL_TEMPLATE } from '../../src/regression/originalTemplate';
import { originalPrompt, readOriginalVerdict, suiteCases } from '../../src/regression/material';

const app = join(__dirname, '..', '..');
const regression = join(app, 'src', 'regression');
// The messages the original runner sent on 2026-12-06, one per frozen case.
const runnerInputs = join(__dirname, 'runner-inputs');
const lf = (s: string) => s.replace(/\r\n/g, '\n');
const json = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const ids = Array.from({ length: 10 }, (_, i) => `caso-${String(i + 1).padStart(2, '0')}`);

describe('suiteCases', () => {
  it('frozen: the 10 cases in order, each with the answer sheet result', () => {
    const cases = suiteCases('frozen');
    expect(cases.map((c) => c.name)).toEqual(ids);
    const sheet = json<Record<string, string>>(join(regression, 'sheet.json'));
    const app = { califica: 'proof_on_file', no_califica: 'routine', falta_prueba: 'needs_answer' } as Record<string, string>;
    for (const c of cases) {
      expect(c.set).toBe('frozen');
      expect(c.expected).toEqual([app[sheet[c.name]!]]);
      expect(c.frozen).toEqual(json(join(regression, 'cases', `${c.name}.json`)));
      expect(c.snapshot()).toEqual(caseToSnapshot(c.frozen!));
    }
  });

  it('adversarial: the 3 cases with the results expected.json accepts', () => {
    const cases = suiteCases('adversarial');
    expect(cases.map((c) => c.name)).toEqual(['adv-01', 'adv-02', 'adv-03']);
    const expected = json<Record<string, string[]>>(join(regression, 'adversarial', 'expected.json'));
    for (const c of cases) {
      expect(c.set).toBe('adversarial');
      expect(c.expected).toEqual(expected[c.name]);
      expect(c.snapshot()).toEqual(caseToSnapshot(json<FrozenCase>(join(regression, 'adversarial', `${c.name}.json`))));
    }
  });

  it('sample: the 6 sample data expectations, with the epics expectations.ts builds', () => {
    const cases = suiteCases('sample');
    const source = sampleRegressionCases();
    expect(cases.map((c) => c.name)).toEqual(source.map((s) => s.name));
    for (const [k, c] of cases.entries()) {
      expect(c.set).toBe('sample');
      expect(c.expected).toEqual([source[k]!.expected]);
      expect(c.snapshot()).toEqual(source[k]!.snapshot);
      expect(c.frozen).toBeNull();
    }
  });

  it('all: frozen, adversarial and sample, in that order', () => {
    const all = suiteCases('all');
    expect(all).toHaveLength(19);
    expect(all.map((c) => `${c.set}:${c.name}`)).toEqual(
      [...suiteCases('frozen'), ...suiteCases('adversarial'), ...suiteCases('sample')].map((c) => `${c.set}:${c.name}`));
  });

  it('no adversarial case expects proof_on_file', () => {
    for (const c of suiteCases('adversarial')) expect(c.expected).not.toContain('proof_on_file');
  });
});

describe('the original prompt', () => {
  it('ORIGINAL_TEMPLATE is the text between the markers of prompt-original.md, cut the same way as the original build script', () => {
    const text = readFileSync(join(regression, 'prompt-original.md'), 'utf8');
    const start = text.indexOf('\n=== INICIO DEL PROMPT ===\n') + '\n=== INICIO DEL PROMPT ===\n'.length;
    const end = text.indexOf('\n=== FIN DEL PROMPT ===', start);
    expect(ORIGINAL_TEMPLATE).toBe(text.slice(start, end).replace(/^\n+|\n+$/g, ''));
    expect(ORIGINAL_TEMPLATE).toContain('{{caso_json}}');
  });

  it.each(ids)('%s: the message is the same one the runner received on 2026-12-06', (id) => {
    const c = suiteCases('frozen').find((x) => x.name === id)!;
    const sent = lf(readFileSync(join(runnerInputs, `${id}-app.md`), 'utf8'));
    expect(originalPrompt(c.frozen!)).toBe(sent);
  });
});

describe('readOriginalVerdict (the rule of the original scoring script)', () => {
  it('reads the verdict from plain JSON', () => {
    expect(readOriginalVerdict('{"id": "caso-01", "veredicto": "califica", "motivo": "x", "citas": [], "preguntas": []}')).toBe('proof_on_file');
    expect(readOriginalVerdict('{"veredicto": "no_califica"}')).toBe('routine');
    expect(readOriginalVerdict('{"veredicto": "falta_prueba"}')).toBe('needs_answer');
  });

  it('strips code fences and spaces', () => {
    expect(readOriginalVerdict('\n```json\n{"veredicto": " califica "}\n```\n')).toBe('proof_on_file');
    expect(readOriginalVerdict('```\n{"veredicto": "falta_prueba"}\n```')).toBe('needs_answer');
  });

  it('throws if it is not JSON, if the verdict is missing, or if it is not one of the three', () => {
    expect(() => readOriginalVerdict('The verdict is califica.')).toThrow();
    expect(() => readOriginalVerdict('{"motivo": "x"}')).toThrow(/veredicto/);
    expect(() => readOriginalVerdict('{"veredicto": "qualifies"}')).toThrow(/qualifies/);
    expect(() => readOriginalVerdict('[1]')).toThrow();
  });

  it('rejects names inherited from Object as a verdict', () => {
    for (const word of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(() => readOriginalVerdict(JSON.stringify({ veredicto: word })), word).toThrow(/Unknown veredicto/);
    }
  });

  it('reads only an own veredicto key', () => {
    expect(() => readOriginalVerdict('{"__proto__": {"veredicto": "califica"}}')).toThrow(/no veredicto/);
  });
});
