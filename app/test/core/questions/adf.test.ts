import { describe, expect, it } from 'vitest';
import { questionCommentAdf } from '../../../src/core/questions/adf';
import type { QuestionDraft } from '../../../src/core/types';

type Node = { type: string; text?: string; attrs?: Record<string, unknown>; content?: Node[]; version?: number };

const qs: QuestionDraft[] = [
  { issue: 'PW-1502', test: 'experimentation', text: 'In PW-1502: you wrote "tried a few things". Which alternatives did you try?' },
  { issue: 'PW-1502', test: 'uncertainty', text: 'In PW-1502: what was unknown when this work started?' },
];
const mentions = (doc: Node): Node[] => {
  const out: Node[] = [];
  const walk = (n: Node) => { if (n.type === 'mention') out.push(n); n.content?.forEach(walk); };
  walk(doc);
  return out;
};
const paragraphText = (p: Node): string => (p.content ?? []).map((n) => n.text ?? '').join('');

describe('questionCommentAdf', () => {
  it('is an ADF version 1 document that mentions the real person', () => {
    const doc = questionCommentAdf({ key: '557058:abc-123', name: 'Ana Ruiz' }, qs) as Node;
    expect(doc.type).toBe('doc');
    expect(doc.version).toBe(1);
    const m = mentions(doc);
    expect(m).toHaveLength(1);
    expect(m[0]!.attrs!.id).toBe('557058:abc-123');
  });

  it('mentions no one if the person is from the sample data or there is no assignee', () => {
    expect(mentions(questionCommentAdf({ key: 'sample:maya', name: 'Maya' }, qs) as Node)).toHaveLength(0);
    expect(mentions(questionCommentAdf(null, qs) as Node)).toHaveLength(0);
  });

  it('puts each question in its own paragraph and closes with the fixed sentence', () => {
    const doc = questionCommentAdf(null, qs) as Node;
    const paragraphs = doc.content!;
    expect(paragraphs.every((p) => p.type === 'paragraph')).toBe(true);
    const texts = paragraphs.map(paragraphText);
    for (const q of qs) expect(texts).toContain(q.text);
    expect(texts[texts.length - 1]).toBe('Your answer is saved as dated proof for the R&D credit.');
  });
});
