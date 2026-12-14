// The comment the app uses to ask on the ticket, in ADF format.
// It mentions the assignee only if it is a real account: the people in the sample data and the frozen cases do not exist in Jira.
import type { Person, QuestionDraft } from '../types';

const CLOSING = 'Your answer is saved as dated proof for the R&D credit.';
const NOT_ACCOUNTS = ['sample:', 'case:'];

const text = (t: string) => ({ type: 'text', text: t });
const paragraph = (...content: object[]) => ({ type: 'paragraph', content });

export function isRealAccount(p: Person | null): p is Person {
  return p !== null && !NOT_ACCOUNTS.some((prefix) => p.key.startsWith(prefix));
}

export function questionCommentAdf(mention: Person | null, qs: QuestionDraft[]): object {
  const intro = qs.length === 1 ? 'One question for the R&D credit record:' : 'A few questions for the R&D credit record:';
  const opening = isRealAccount(mention)
    ? paragraph({ type: 'mention', attrs: { id: mention.key, text: `@${mention.name}` } }, text(` ${intro}`))
    : paragraph(text(intro));
  return {
    version: 1,
    type: 'doc',
    content: [opening, ...qs.map((q) => paragraph(text(q.text))), paragraph(text(CLOSING))],
  };
}
