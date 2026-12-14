import type { QuestionDraft, TestKey } from '../types';

/**
 * The fixed question for a test. quote: an already verified quote from that ticket (2026-12-09); if given, the
 * question quotes it first, in the same shape the model's good questions use: `In KEY you wrote "…". Which …?`
 */
export function fallbackQuestion(issue: string, test: TestKey, quote?: string | null): QuestionDraft {
  const prompt = test === 'uncertainty'
    ? "what was unknown when this work started, and why didn't the standard approach settle it?"
    : test === 'experimentation'
      ? 'which alternatives did you try, and how did you compare them?'
      : 'what new or improved capability was this work meant to deliver?';
  const cited = quote?.trim();
  if (!cited) return { issue, test, text: 'In ' + issue + ': ' + prompt };
  return { issue, test, text: `In ${issue} you wrote "${cited}". ${prompt.charAt(0).toUpperCase()}${prompt.slice(1)}` };
}
