import { createHash } from 'node:crypto';
import type { Head, LedgerRow } from '../types';

export const GENESIS = '0'.repeat(64);

export function contentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type RowBody = Omit<LedgerRow, 'id' | 'prevHash' | 'rowHash'>;

export function rowHash(prevHash: string, r: RowBody): string {
  const fields = [r.epic, r.n, r.issue, r.kind, r.text, r.author.key, r.author.name,
    r.jiraDate, r.capturedAt, r.sourceId, r.contentHash, r.supersedes];
  return contentHash(`${prevHash}\n${JSON.stringify(fields)}`);
}

export function verifyChain(rows: LedgerRow[], anchors: Head[]): { ok: true } | { ok: false; brokenAt: number } {
  let n = 1;
  let prevHash = GENESIS;
  for (const row of rows) {
    if (row.n !== n || row.prevHash !== prevHash || row.contentHash !== contentHash(row.text)
      || row.rowHash !== rowHash(prevHash, row)) {
      return { ok: false, brokenAt: n };
    }
    prevHash = row.rowHash;
    n++;
  }
  for (const anchor of anchors) {
    const expectedHash = anchor.n === 0 ? GENESIS : rows[anchor.n - 1]?.rowHash;
    if (expectedHash !== anchor.rowHash) return { ok: false, brokenAt: anchor.n };
  }
  return { ok: true };
}
