import { describe, expect, it } from 'vitest';
import { toSheetVerdict } from '../../../src/core/ai/map';

describe('toSheetVerdict', () => {
  it.each([
    ['proof_on_file', 'califica'],
    ['routine', 'no_califica'],
    ['needs_answer', 'falta_prueba'],
  ] as const)('%s → %s', (v, hoja) => {
    expect(toSheetVerdict(v)).toBe(hoja);
  });
});
