// Maps the app's result to the verdict used in the answer sheet of the frozen cases.
// The regression and the earlier offline AI test use it to count.
import type { Verdict } from '../types';

export type SheetVerdict = 'califica' | 'no_califica' | 'falta_prueba';

const SHEET: Record<Verdict, SheetVerdict> = {
  proof_on_file: 'califica',
  routine: 'no_califica',
  needs_answer: 'falta_prueba',
};

export function toSheetVerdict(v: Verdict): SheetVerdict {
  return SHEET[v];
}
