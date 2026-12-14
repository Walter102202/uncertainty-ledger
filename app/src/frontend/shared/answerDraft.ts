// The answer typed in the ticket block. The opId is created when typing that answer starts
// and is reused on every retry: that way the server does not save the same comment twice.
// If a save did not finish, its text and opId are set aside (`pending`) until a save works:
// the same text, even if deleted and pasted again, comes back with the same opId.

export interface Draft {
  text: string; opId: string | null; saving: boolean; error: string | null; savedLedgerId: number | null;
  pending: { text: string; opId: string } | null;
}
export type DraftAction =
  | { t: 'type'; text: string }
  | { t: 'use_sample'; text: string }
  | { t: 'saving' }
  | { t: 'saved'; ledgerId: number }
  | { t: 'failed'; error: string; opId?: string };

export const EMPTY_DRAFT: Draft = { text: '', opId: null, saving: false, error: null, savedLedgerId: null, pending: null };

let counter = 0;
/** Unique within the browser session; the server uses it only to avoid repeating a write. */
export function newOpId(now: number = Date.now(), rand: () => number = Math.random): string {
  counter += 1;
  return `op-${now.toString(36)}-${Math.floor(rand() * 36 ** 6).toString(36)}${counter.toString(36)}`;
}

function opIdFor(d: Draft, text: string, makeId: () => string): string | null {
  if (text.trim() === '') return null;
  if (d.pending && text.trim() === d.pending.text) return d.pending.opId;
  // A text different from the set-aside one is another answer: it cannot carry the set-aside opId.
  if (d.opId && d.opId !== d.pending?.opId) return d.opId;
  return makeId();
}

export function answerDraft(d: Draft, a: DraftAction, makeId: () => string = () => newOpId()): Draft {
  switch (a.t) {
    case 'type':
    case 'use_sample':
      return { ...d, text: a.text, opId: opIdFor(d, a.text, makeId), error: null };
    case 'saving':
      return d.opId ? { ...d, saving: true, error: null, pending: { text: d.text.trim(), opId: d.opId } } : d;
    case 'saved': return { ...EMPTY_DRAFT, savedLedgerId: a.ledgerId };
    case 'failed': {
      // The save may have finished with another opId (OP_REUSED): the text is bound to that one.
      if (!a.opId || !d.pending) return { ...d, saving: false, error: a.error };
      const pending = { ...d.pending, opId: a.opId };
      return { ...d, saving: false, error: a.error, pending, opId: d.opId === d.pending.opId ? a.opId : d.opId };
    }
  }
}

export function canSave(d: Draft): boolean {
  return !d.saving && d.text.trim().length > 0;
}
