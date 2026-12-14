import { describe, expect, it } from 'vitest';
import { MODELS } from '../../../src/core/ai/models';

// Decision of 2026-12-09: on Forge, Haiku 5.5 first, Sonnet 5.5 as fallback, never Opus.
describe('the evaluation models', () => {
  it('uses Haiku 5.5 and, if Forge retires it, Sonnet 5.5', () => {
    expect(MODELS).toEqual({ primary: 'claude-haiku-5-5', fallback: 'claude-sonnet-5-5' });
  });

  it('never uses Opus', () => {
    expect(JSON.stringify(MODELS)).not.toMatch(/opus/i);
  });
});
