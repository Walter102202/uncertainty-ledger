import { expect, it } from 'vitest';
import { contentHash, GENESIS, rowHash, verifyChain } from '../../../src/core/ledger/chain';
import type { LedgerRow } from '../../../src/core/types';

function makeRow(n: number, prevHash: string): LedgerRow {
  const text = `Dated record ${n}`;
  const row: LedgerRow = {
    id: n + 10, epic: 'PW-1500', n, issue: 'PW-1502', kind: 'quote', text,
    author: { key: 'ben', name: 'Ben' }, jiraDate: '2026-05-15', capturedAt: '2026-05-16',
    sourceId: 'comment:PW-1502#1@2026-05-15', contentHash: contentHash(text), supersedes: null,
    prevHash, rowHash: '',
  };
  return { ...row, rowHash: rowHash(prevHash, row) };
}

function chain() {
  const first = makeRow(1, GENESIS);
  const second = makeRow(2, first.rowHash);
  return [first, second, makeRow(3, second.rowHash)] as const;
}

it('content_hash_matches_known_sha256', () => {
  expect(contentHash("tried a few things, the obvious ones didn't help much"))
    .toBe('52302a09070e94b6da2a9717e2f60e2116656f4764eadd8739fe233039e4487c');
  expect(GENESIS).toBe('0'.repeat(64));
});

const changes: [string, Partial<LedgerRow>][] = [
  ['epic', { epic: 'PW-1506' }], ['n', { n: 2 }], ['issue', { issue: 'PW-1503' }],
  ['kind', { kind: 'answer' }], ['text', { text: 'Different text' }],
  ['author.key', { author: { key: 'other', name: 'Ben' } }],
  ['author.name', { author: { key: 'ben', name: 'Benjamin' } }],
  ['jiraDate', { jiraDate: null }], ['capturedAt', { capturedAt: '2026-05-17' }],
  ['sourceId', { sourceId: 'comment:PW-1502#2@2026-06-26' }],
  ['contentHash', { contentHash: 'different' }], ['supersedes', { supersedes: 1 }],
];

it.each(changes)('row_hash_changes_with_%s', (_field, change) => {
  const first = makeRow(1, GENESIS);
  expect(rowHash(GENESIS, { ...first, ...change })).not.toBe(first.rowHash);
});

it('verifies_three_linked_rows', () => {
  expect(verifyChain([...chain()], [])).toEqual({ ok: true });
});

it('detects_changed_row_text', () => {
  const [first, second, third] = chain();
  expect(verifyChain([first, { ...second, text: 'Edited' }, third], []))
    .toEqual({ ok: false, brokenAt: 2 });
});

it('detects_removed_middle_row', () => {
  const [first, , third] = chain();
  expect(verifyChain([first, third], [])).toEqual({ ok: false, brokenAt: 2 });
});

it('detects_reordered_rows', () => {
  const [first, second, third] = chain();
  expect(verifyChain([first, third, second], [])).toEqual({ ok: false, brokenAt: 2 });
});

it('detects_missing_tail_against_saved_anchor', () => {
  const [first, second, { n, rowHash }] = chain();
  expect(verifyChain([first, second], [{ n, rowHash }])).toEqual({ ok: false, brokenAt: 3 });
});

it('allows_append_after_saved_anchor', () => {
  const rows = chain();
  const { n, rowHash } = rows[1];
  expect(verifyChain([...rows], [{ n, rowHash }])).toEqual({ ok: true });
});

it('accepts_genesis_anchor_before_and_after_rows_are_appended', () => {
  const origin = { n: 0, rowHash: GENESIS };
  const rows = [...chain()];
  expect(verifyChain([], [origin])).toEqual({ ok: true });
  expect(verifyChain(rows, [origin, { n: 1, rowHash: rows[0]!.rowHash }])).toEqual({ ok: true });
  expect(verifyChain(rows, [{ ...origin, rowHash: rows[0]!.rowHash }])).toEqual({ ok: false, brokenAt: 0 });
});
