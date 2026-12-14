// Saving the answer with the answerQuestion.ts rules: one opId per text; IN_PROGRESS and NOT_QUEUED are
// retried with the same opId (IN_PROGRESS after a short wait); OP_REUSED is saved again with a new opId.
import { describe, expect, it } from 'vitest';
import { IN_PROGRESS_WAIT_MS, SAVE_ATTEMPTS, saveAnswerWithRetry } from '../../src/frontend/shared/saveAnswer';

/** Fake server: answers in order; records the opId of each call. */
function server(...replies: (string | number)[]) {
  const opIds: string[] = [];
  const sleeps: number[] = [];
  let i = 0;
  let n = 1;
  return {
    opIds, sleeps,
    deps: {
      save: async (opId: string) => {
        opIds.push(opId);
        const r = replies[Math.min(i++, replies.length - 1)]!;
        if (typeof r === 'string') throw new Error(r);
        return { ledgerId: r };
      },
      newOpId: () => `op-new-${n++}`,
      sleep: async (ms: number) => { sleeps.push(ms); },
    },
  };
}

describe('saveAnswerWithRetry', () => {
  it('saves once when the server takes it', async () => {
    const s = server(142);
    expect(await saveAnswerWithRetry(s.deps, 'op-1')).toEqual({ ok: true, ledgerId: 142, opId: 'op-1' });
    expect(s.opIds).toEqual(['op-1']);
  });

  it('waits a moment and retries IN_PROGRESS with the same opId', async () => {
    const s = server('IN_PROGRESS: Your answer is still being saved.', 142);
    expect(await saveAnswerWithRetry(s.deps, 'op-1')).toEqual({ ok: true, ledgerId: 142, opId: 'op-1' });
    expect(s.opIds).toEqual(['op-1', 'op-1']);
    expect(s.sleeps).toEqual([IN_PROGRESS_WAIT_MS]);
  });

  it('waits a moment and retries SETTING_UP with the same opId, like IN_PROGRESS', async () => {
    const s = server('SETTING_UP: Setting up. Try again in a minute.', 142);
    expect(await saveAnswerWithRetry(s.deps, 'op-1')).toEqual({ ok: true, ledgerId: 142, opId: 'op-1' });
    expect(s.opIds).toEqual(['op-1', 'op-1']);
    expect(s.sleeps).toEqual([IN_PROGRESS_WAIT_MS]);
  });

  it('retries NOT_QUEUED with the same opId right away', async () => {
    const s = server('NOT_QUEUED', 142);
    expect(await saveAnswerWithRetry(s.deps, 'op-1')).toEqual({ ok: true, ledgerId: 142, opId: 'op-1' });
    expect(s.opIds).toEqual(['op-1', 'op-1']);
    expect(s.sleeps).toEqual([]);
  });

  it('saves again with a new opId after OP_REUSED, and keeps that opId for the text', async () => {
    const s = server('OP_REUSED', 142);
    expect(await saveAnswerWithRetry(s.deps, 'op-1')).toEqual({ ok: true, ledgerId: 142, opId: 'op-new-1' });
    expect(s.opIds).toEqual(['op-1', 'op-new-1']);
  });

  it('gives up after a few tries and returns the last error with the opId to keep', async () => {
    const s = server('IN_PROGRESS');
    const out = await saveAnswerWithRetry(s.deps, 'op-1');
    expect(out).toMatchObject({ ok: false, opId: 'op-1' });
    expect(s.opIds).toHaveLength(SAVE_ATTEMPTS);
  });

  it('does not retry other errors', async () => {
    const s = server('FORBIDDEN');
    expect(await saveAnswerWithRetry(s.deps, 'op-1')).toMatchObject({ ok: false, opId: 'op-1' });
    expect(s.opIds).toEqual(['op-1']);
  });
});
