import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, type Draft, answerDraft, canSave, newOpId } from '../../src/frontend/shared/answerDraft';

let n = 0;
const ids = () => `op-${++n}`;
const run = (d: Draft, ...actions: Parameters<typeof answerDraft>[1][]) => actions.reduce((s, a) => answerDraft(s, a, ids), d);

describe('answerDraft', () => {
  it('creates the opId when the person starts typing that answer', () => {
    n = 0;
    const d = run(EMPTY_DRAFT, { t: 'type', text: 'T' }, { t: 'type', text: 'Tried 3' });
    expect(d).toMatchObject({ text: 'Tried 3', opId: 'op-1', saving: false, error: null });
  });

  it('keeps the same opId when a failed save is tried again', () => {
    n = 0;
    const failed = run(EMPTY_DRAFT, { t: 'type', text: 'Tried 3' }, { t: 'saving' }, { t: 'failed', error: 'Something went wrong. Try again.' });
    expect(failed).toMatchObject({ opId: 'op-1', saving: false, error: 'Something went wrong. Try again.', text: 'Tried 3' });
    expect(run(failed, { t: 'saving' }).opId).toBe('op-1');
  });

  it('starts a new answer with a new opId after a save works', () => {
    n = 0;
    const saved = run(EMPTY_DRAFT, { t: 'type', text: 'Tried 3' }, { t: 'saving' }, { t: 'saved', ledgerId: 142 });
    expect(saved).toMatchObject({ text: '', opId: null, saving: false, savedLedgerId: 142 });
    expect(run(saved, { t: 'type', text: 'More' }).opId).toBe('op-2');
  });

  it('fills the box with the sample answer without saving it', () => {
    n = 0;
    const d = run(EMPTY_DRAFT, { t: 'use_sample', text: 'Tried 3. (1) Caching…' });
    expect(d).toMatchObject({ text: 'Tried 3. (1) Caching…', opId: 'op-1', saving: false });
  });

  it('drops the opId when the box is emptied', () => {
    n = 0;
    expect(run(EMPTY_DRAFT, { t: 'type', text: 'x' }, { t: 'type', text: '' }).opId).toBeNull();
  });
});

describe('answerDraft: the opId stays with the text of a save that did not finish', () => {
  const failed = () => {
    n = 0;
    return run(EMPTY_DRAFT, { t: 'type', text: 'Tried 3' }, { t: 'saving' }, { t: 'failed', error: 'Something went wrong. Try again.' });
  };

  it('reuses the opId when the field is cleared and the same text is pasted back', () => {
    const d = run(failed(), { t: 'type', text: '' }, { t: 'type', text: 'Tried 3' });
    expect(d.opId).toBe('op-1');
  });

  it('reuses it when the same text comes back with spaces around it', () => {
    expect(run(failed(), { t: 'type', text: '' }, { t: 'type', text: '  Tried 3 ' }).opId).toBe('op-1');
  });

  it('gives a different text its own opId, and the pending text gets its opId back', () => {
    const changed = run(failed(), { t: 'type', text: 'Tried 4' });
    expect(changed.opId).toBe('op-2');
    expect(run(changed, { t: 'type', text: 'Tried 3' }).opId).toBe('op-1');
  });

  it('reuses it when the sample answer is the text that failed', () => {
    n = 0;
    const d = run(EMPTY_DRAFT, { t: 'use_sample', text: 'Sample' }, { t: 'saving' }, { t: 'failed', error: 'x' },
      { t: 'type', text: '' }, { t: 'use_sample', text: 'Sample' });
    expect(d.opId).toBe('op-1');
  });

  it('binds the text to the opId the save ended with (a new one after OP_REUSED)', () => {
    const d = run(failed(), { t: 'saving' }, { t: 'failed', error: 'x', opId: 'op-9' });
    expect(d.opId).toBe('op-9');
    expect(run(d, { t: 'type', text: '' }, { t: 'type', text: 'Tried 3' }).opId).toBe('op-9');
  });

  it('forgets the pending text once a save works', () => {
    const d = run(failed(), { t: 'saving' }, { t: 'saved', ledgerId: 9 }, { t: 'type', text: 'Tried 3' });
    expect(d.opId).toBe('op-2');
  });
});

describe('canSave', () => {
  it('needs text and no save in progress', () => {
    expect(canSave({ ...EMPTY_DRAFT, text: '   ' })).toBe(false);
    expect(canSave({ ...EMPTY_DRAFT, text: 'Tried 3', opId: 'op-1' })).toBe(true);
    expect(canSave({ ...EMPTY_DRAFT, text: 'Tried 3', opId: 'op-1', saving: true })).toBe(false);
  });
});

describe('newOpId', () => {
  it('gives different ids each time', () => {
    const a = newOpId();
    const b = newOpId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^op-[0-9a-z]+-[0-9a-z]+$/);
  });
});
