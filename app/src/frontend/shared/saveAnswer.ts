// Saves the answer with the answerQuestion rules. One opId per text:
// - IN_PROGRESS: another call with that opId is posting; wait a moment and retry with the same opId.
// - SETTING_UP: the database is still being set up (src/entry/errors.ts); same as IN_PROGRESS.
// - NOT_QUEUED: the answer was saved but the evaluation did not enter the queue; retry with the same opId.
// - OP_REUSED: that opId is already bound to another text; save again with a new opId.
import { hasCode } from './errors';

export const IN_PROGRESS_WAIT_MS = 1500;
export const SAVE_ATTEMPTS = 4;

export type SaveOutcome =
  | { ok: true; ledgerId: number; opId: string }
  | { ok: false; error: unknown; opId: string };

export async function saveAnswerWithRetry(d: {
  save: (opId: string) => Promise<{ ledgerId: number }>;
  newOpId: () => string;
  sleep: (ms: number) => Promise<void>;
}, opId: string): Promise<SaveOutcome> {
  let current = opId;
  let last: unknown = null;
  for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt++) {
    try {
      const { ledgerId } = await d.save(current);
      return { ok: true, ledgerId, opId: current };
    } catch (e) {
      last = e;
      if (attempt === SAVE_ATTEMPTS) break;
      if (hasCode(e, 'IN_PROGRESS') || hasCode(e, 'SETTING_UP')) await d.sleep(IN_PROGRESS_WAIT_MS);
      else if (hasCode(e, 'OP_REUSED')) current = d.newOpId();
      else if (!hasCode(e, 'NOT_QUEUED')) break;
    }
  }
  return { ok: false, error: last, opId: current };
}
