// How a ledger row reads, and the result of verifying the chain.
// The app says the ledger shows any change; never that it cannot be rewritten.
import type { LedgerRowView, LedgerView } from '../../core/types';
import { entryNumber, formatDate } from './format';

export const LEDGER_FOOTNOTE = 'Entries are only added. Any later change to an entry shows when you verify the chain.';

export interface LedgerLine { title: string; text: string; hashes: string; note: string | null }

export function ledgerLine(r: LedgerRowView): LedgerLine {
  return {
    title: [`${entryNumber(r.id)} ${r.kind}`, r.issue, r.author, formatDate(r.date)].join(' · '),
    text: r.text,
    hashes: `sha256 ${r.shortHash} · prev ${r.shortPrev}`,
    note: r.superseded ? 'Edited later in Jira. The new version is a new entry; this one stays.' : null,
  };
}

export function chainLine(c: LedgerView['chain']): { ok: boolean; text: string } {
  if (c.ok) return { ok: true, text: `Chain intact: ${c.rows} ${c.rows === 1 ? 'entry' : 'entries'} checked.` };
  return { ok: false, text: `Chain broken in ${c.brokenEpic ?? 'one epic'}: an entry was changed, removed or reordered after it was saved.` };
}
