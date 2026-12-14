// The fixed question of each test (src/core/questions/templates.ts). Since 2026-12-09 it can carry a verified quote
// from the ticket, in the same shape the good model questions use
import { describe, expect, it } from 'vitest';
import { fallbackQuestion } from '../../../src/core/questions/templates';

describe('fallbackQuestion', () => {
  it('without a quote, names the ticket and asks the fixed question of the test', () => {
    expect(fallbackQuestion('PW-1502', 'experimentation').text).toBe('In PW-1502: which alternatives did you try, and how did you compare them?');
    expect(fallbackQuestion('PW-1502', 'uncertainty').text)
      .toBe("In PW-1502: what was unknown when this work started, and why didn't the standard approach settle it?");
    expect(fallbackQuestion('PW-1502', 'technological').text).toBe('In PW-1502: what new or improved capability was this work meant to deliver?');
  });

  it('with a verified quote, cites it before the same question', () => {
    expect(fallbackQuestion('PW-1502', 'experimentation', "tried a few things, the obvious ones didn't help much")).toEqual({
      issue: 'PW-1502', test: 'experimentation',
      text: "In PW-1502 you wrote \"tried a few things, the obvious ones didn't help much\". Which alternatives did you try, and how did you compare them?",
    });
    expect(fallbackQuestion('PW-1502', 'uncertainty', 'new approach in PR #2231').text)
      .toBe("In PW-1502 you wrote \"new approach in PR #2231\". What was unknown when this work started, and why didn't the standard approach settle it?");
  });

  it('an empty quote is no quote', () => {
    expect(fallbackQuestion('PW-1502', 'experimentation', '  ')).toEqual(fallbackQuestion('PW-1502', 'experimentation'));
  });
});
