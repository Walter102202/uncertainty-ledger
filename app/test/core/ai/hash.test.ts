import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { caseToSnapshot } from '../../../src/core/ai/cases';
import { snapshotHash } from '../../../src/core/ai/hash';
import type { CommentSnap, EpicSnapshot, FrozenCase, LinkedItem } from '../../../src/core/types';

const base = (): EpicSnapshot =>
  caseToSnapshot(JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'regression', 'cases', 'caso-08.json'), 'utf8')) as FrozenCase);

const appComment: CommentSnap = {
  id: 'app-1', author: { key: 'app', name: 'App' }, created: '2026-12-08T10:00:00.000Z', updated: null, updateAuthor: null,
  body: 'In PW-1502: which alternatives did you try?', byApp: true,
};
const humanComment: CommentSnap = { ...appComment, id: 'h-1', author: { key: 'u1', name: 'Ana' }, body: 'We tried three heuristics.', byApp: false };

const pr = (id: string, state = 'MERGED'): LinkedItem => ({
  issue: 'PW-1502', kind: 'pull_request', id, title: `PR ${id}`, state, detail: null, url: null, author: 'Ana', date: '2026-03-01',
});

describe('snapshotHash', () => {
  it('is a hex SHA-256 and does not depend on the order of tickets, comments, labels or links', () => {
    const a = base();
    const b = base();
    b.issues.reverse();
    for (const i of b.issues) { i.comments.reverse(); i.labels.reverse(); }
    expect(snapshotHash(a, [pr('1'), pr('2')])).toMatch(/^[0-9a-f]{64}$/);
    expect(snapshotHash(b, [pr('2'), pr('1')])).toBe(snapshotHash(a, [pr('1'), pr('2')]));
  });

  it('does not change with an app comment or with the hours', () => {
    const a = base();
    const b = base();
    b.issues[1]!.comments.push(appComment);
    b.issues[0]!.worklogs.push({ id: 'w9', author: { key: 'u1', name: 'Ana' }, started: '2026-01-01', seconds: 3600, updated: '2026-01-01' });
    b.hoursRead = false;
    expect(snapshotHash(b, [])).toBe(snapshotHash(a, []));
  });

  it('changes with a human comment, an edit, a change of text, status or version', () => {
    const h = snapshotHash(base(), []);
    const withComment = base(); withComment.issues[1]!.comments.push(humanComment);
    const edited = base(); edited.issues[1]!.comments[0]!.updated = '2026-12-08T11:00:00.000Z';
    const summary = base(); summary.issues[0]!.summary += ' v2';
    const status = base(); status.issues[0]!.status = 'Reopened';
    const release = base(); release.releases.push({ version: '9.9', released: '2026-12-01', notes: 'x' });
    for (const s of [withComment, edited, summary, status, release]) expect(snapshotHash(s, [])).not.toBe(h);
  });

  it('changes when linked evidence arrives or changes', () => {
    const s = base();
    expect(snapshotHash(s, [pr('1')])).not.toBe(snapshotHash(s, []));
    expect(snapshotHash(s, [pr('1', 'OPEN')])).not.toBe(snapshotHash(s, [pr('1', 'MERGED')]));
  });
});
