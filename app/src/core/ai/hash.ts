// Fingerprint of what the AI reads. If it did not change, the model is not paid for again.
// Sorts everything in a stable way. Leaves out the app's own comments and the hours: neither changes the decision.
import { createHash } from 'node:crypto';
import type { CommentSnap, EpicSnapshot, IssueSnap, LinkedItem, Person } from '../types';

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (xs: string[]): string[] => [...xs].sort(byText);
const who = (p: Person | null): [string, string] | null => (p ? [p.key, p.name] : null);

const comment = (c: CommentSnap) => [c.id, who(c.author), c.created, c.updated, who(c.updateAuthor), c.body];

const issue = (i: IssueSnap) => [
  i.id, i.key, i.type, i.summary, i.description, sorted(i.labels), sorted(i.components), i.status, i.done,
  i.created, i.resolved, sorted(i.fixVersions),
  i.comments.filter((c) => !c.byApp)
    .sort((a, b) => byText(a.created, b.created) || byText(a.id, b.id))
    .map(comment),
];

const link = (l: LinkedItem) => [l.issue, l.kind, l.id, l.title, l.state, l.detail, l.url, l.author, l.date];

export function snapshotHash(s: EpicSnapshot, links: LinkedItem[]): string {
  const canonical = [
    s.projectKey, s.isSample, s.company,
    s.releases.map((r) => [r.version, r.released, r.notes]).sort((a, b) => byText(JSON.stringify(a), JSON.stringify(b))),
    issue(s.epic),
    [...s.issues].sort((a, b) => byText(a.key, b.key) || byText(a.id, b.id)).map(issue),
    links.map(link).sort((a, b) => byText(JSON.stringify(a), JSON.stringify(b))),
  ];
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}
