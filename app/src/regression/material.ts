// What the regression runs inside Forge. It is imported, not read from disk: Forge bundles
// the .json files but does not allow reading loose files at runtime.
//   frozen       the 10 frozen cases, with the result from the answer sheet
//   adversarial  the 3 adversarial cases, with the results each one accepts (none accepts proof_on_file)
//   sample       the 6 sample data expectations (core/sample/expectations.ts)
// The baseline uses the original prompt built the same way as in the blind test of 2026-12-06
// and reads the verdict the same way that test counted it.
import type { EpicSnapshot, FrozenCase, LinkedItem, Suite, Verdict } from '../core/types';
import { caseToSnapshot } from '../core/ai/cases';
import { sampleRegressionCases } from '../core/sample/expectations';
import { ORIGINAL_TEMPLATE } from './originalTemplate';
import caso01 from './cases/caso-01.json';
import caso02 from './cases/caso-02.json';
import caso03 from './cases/caso-03.json';
import caso04 from './cases/caso-04.json';
import caso05 from './cases/caso-05.json';
import caso06 from './cases/caso-06.json';
import caso07 from './cases/caso-07.json';
import caso08 from './cases/caso-08.json';
import caso09 from './cases/caso-09.json';
import caso10 from './cases/caso-10.json';
import sheet from './sheet.json';
import adv01 from './adversarial/adv-01.json';
import adv02 from './adversarial/adv-02.json';
import adv03 from './adversarial/adv-03.json';
import adversarialExpected from './adversarial/expected.json';

export type RegressionSet = 'frozen' | 'adversarial' | 'sample';

export interface RegressionCase {
  set: RegressionSet;
  /** caso-01…caso-10, adv-01…adv-03, or the name of the sample data expectation (planner, chat, …) */
  name: string;
  /** The app results that count as a hit */
  expected: Verdict[];
  /** The case as is (frozen only): what the baseline reads */
  frozen: FrozenCase | null;
  snapshot(): EpicSnapshot;
  /** What Teamwork Graph brings for the case: empty except in the video sequence */
  links(): LinkedItem[];
}

/** From the answer sheet to the app's results: the inverse of toSheetVerdict */
const FROM_SHEET: Record<string, Verdict> = { califica: 'proof_on_file', no_califica: 'routine', falta_prueba: 'needs_answer' };
/** Own keys only: 'constructor' or 'toString' are not verdicts */
const own = <T>(o: Record<string, T>, key: string): T | undefined => (Object.hasOwn(o, key) ? o[key] : undefined);

const FROZEN = [caso01, caso02, caso03, caso04, caso05, caso06, caso07, caso08, caso09, caso10] as unknown as FrozenCase[];
const ADVERSARIAL = [adv01, adv02, adv03] as unknown as FrozenCase[];
const SHEET = sheet as Record<string, string>;
const ADVERSARIAL_EXPECTED = adversarialExpected as Record<string, Verdict[]>;

function frozenCases(): RegressionCase[] {
  return FROZEN.map((c) => {
    const expected = own(FROM_SHEET, own(SHEET, c.id) ?? '');
    if (!expected) throw new Error(`No sheet verdict for ${c.id}`);
    return { set: 'frozen', name: c.id, expected: [expected], frozen: c, snapshot: () => caseToSnapshot(c), links: () => [] };
  });
}

function adversarialCases(): RegressionCase[] {
  return ADVERSARIAL.map((c) => {
    const expected = own(ADVERSARIAL_EXPECTED, c.id);
    if (!expected || expected.length === 0) throw new Error(`No expected verdict for ${c.id}`);
    return { set: 'adversarial', name: c.id, expected: [...expected], frozen: null, snapshot: () => caseToSnapshot(c), links: () => [] };
  });
}

function sampleCases(): RegressionCase[] {
  return sampleRegressionCases().map((s) => ({ set: 'sample', name: s.name, expected: [s.expected], frozen: null, snapshot: () => s.snapshot, links: () => s.links }));
}

/** The cases of a suite, always in the same order: frozen, adversarial and sample */
export function suiteCases(suite: Suite): RegressionCase[] {
  return [
    ...(suite === 'frozen' || suite === 'all' ? frozenCases() : []),
    ...(suite === 'adversarial' || suite === 'all' ? adversarialCases() : []),
    ...(suite === 'sample' || suite === 'all' ? sampleCases() : []),
  ];
}

/**
 * The baseline message: the original prompt with the case as two-space JSON, as the blind test built it
 * (Python json.dumps with indent=2 and ensure_ascii=False), and with the final line break of the file its runner read.
 */
export function originalPrompt(c: FrozenCase): string {
  return `${ORIGINAL_TEMPLATE.replace('{{caso_json}}', () => JSON.stringify(c, null, 2))}\n`;
}

/** The verdict of an answer to the original prompt, with the blind test's counting rule: no code fences, JSON, `veredicto`. Throws if it cannot be read */
export function readOriginalVerdict(text: string): Verdict {
  const parsed: unknown = JSON.parse(text.trim().replace(/^```(json)?|```$/gm, '').trim());
  const given = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? own(parsed as Record<string, unknown>, 'veredicto') : undefined;
  if (typeof given !== 'string') throw new Error('The answer has no veredicto');
  const verdict = own(FROM_SHEET, given.trim());
  if (!verdict) throw new Error(`Unknown veredicto "${given.trim()}"`);
  return verdict;
}
