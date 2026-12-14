import { describe, expect, it } from 'vitest';
import type { LedgerRowView, LedgerView } from '../../src/core/types';
import { LEDGER_FOOTNOTE, chainLine, ledgerLine } from '../../src/frontend/shared/ledgerLines';

const row: LedgerRowView = { id: 142, kind: 'answer', issue: 'PW-1502', text: 'Tried 3.', author: 'Ben Okoro', date: '2026-05-15T19:12:00Z',
  shortHash: '9f2c41d0…7be1', shortPrev: '4a07c3e9…02d5', superseded: false };

describe('ledgerLine', () => {
  it('shows number, kind, ticket, author and date, then the hashes', () => {
    expect(ledgerLine(row)).toEqual({
      title: '#0142 answer · PW-1502 · Ben Okoro · May 15, 2026',
      text: 'Tried 3.',
      hashes: 'sha256 9f2c41d0…7be1 · prev 4a07c3e9…02d5',
      note: null,
    });
  });

  it('says when a later edit replaced the entry, without hiding it', () => {
    expect(ledgerLine({ ...row, superseded: true }).note).toBe('Edited later in Jira. The new version is a new entry; this one stays.');
  });
});

describe('chainLine', () => {
  const chain = (c: LedgerView['chain']) => chainLine(c);

  it('says the chain is intact and how many entries it checked', () => {
    expect(chain({ ok: true, rows: 69, brokenEpic: null })).toEqual({ ok: true, text: 'Chain intact: 69 entries checked.' });
  });

  it('names the epic where the chain breaks', () => {
    expect(chain({ ok: false, rows: 69, brokenEpic: 'PW-1500' }))
      .toEqual({ ok: false, text: 'Chain broken in PW-1500: an entry was changed, removed or reordered after it was saved.' });
  });

  it('never claims the ledger cannot be rewritten', () => {
    expect(LEDGER_FOOTNOTE).toBe('Entries are only added. Any later change to an entry shows when you verify the chain.');
    expect(LEDGER_FOOTNOTE).not.toMatch(/cannot be (re)?written|can't be (re)?written|immutable|tamper-proof/i);
  });
});
