// What the page has loaded and in which mode. Switching mode clears the previous mode's data before loading,
// an answer that arrives late from another load is dropped, and an error is shown instead of what was there.
import type { LedgerView, Mode, SectionGView } from '../../core/types';
import { errorText } from './errors';

export interface PageData {
  /** With no mode, the server picks: sample data if there is only sample data; otherwise, real data. */
  mode: Mode | undefined;
  /** Number of the load in progress: only the answer to this load is used. */
  req: number;
  ledger: LedgerView | null; sectionG: SectionGView | null;
  ledgerError: string | null; sectionGError: string | null;
}

export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** `req` is numbered by the caller: each load gets a new one. */
export type PageAction =
  | { t: 'switch'; mode: Mode; req: number }
  | { t: 'reload'; req: number }
  | { t: 'loaded'; req: number; ledger: Settled<LedgerView>; sectionG: Settled<SectionGView> };

export const INITIAL_PAGE: PageData = { mode: undefined, req: 1, ledger: null, sectionG: null, ledgerError: null, sectionGError: null };

/** Picking the mode already shown reloads nothing. */
export function isShown(s: PageData, mode: Mode): boolean {
  return (s.mode ?? s.ledger?.mode) === mode;
}

export function pageData(s: PageData, a: PageAction): PageData {
  switch (a.t) {
    case 'switch':
      return { ...INITIAL_PAGE, mode: a.mode, req: a.req };
    case 'reload':
      return { ...s, req: a.req };
    case 'loaded':
      if (a.req !== s.req) return s;
      return {
        ...s,
        ledger: a.ledger.ok ? a.ledger.value : null,
        ledgerError: a.ledger.ok ? null : errorText(a.ledger.error),
        sectionG: a.sectionG.ok ? a.sectionG.value : null,
        sectionGError: a.sectionG.ok ? null : errorText(a.sectionG.error),
      };
  }
}
