import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError, MSG } from '../../src/app/access';
import { PanelError } from '../../src/app/answerQuestion';
import { INTERNAL_TEXT, SETTING_UP_TEXT, UiError, toUiError } from '../../src/entry/errors';
import { errorText, hasCode } from '../../src/frontend/shared/errors';

afterEach(() => { vi.restoreAllMocks(); });

const notReady = (e: unknown): boolean => e instanceof Error && e.message === 'no tables';

describe('toUiError: one error class for the screens, with the code in front of the message', () => {
  it('keeps the code and text of a PanelError', () => {
    const e = toUiError(new PanelError('IN_PROGRESS'), notReady);
    expect(e).toBeInstanceOf(UiError);
    expect(e.code).toBe('IN_PROGRESS');
    expect(e.message).toBe('IN_PROGRESS: Your answer is still being saved. Try again in a moment.');
  });

  it('keeps the code and text of an AppError', () => {
    const e = toUiError(new AppError('STALE', MSG.stale), notReady);
    expect(e.message).toBe(`STALE: ${MSG.stale}`);
  });

  it('passes a UiError through unchanged', () => {
    const original = new UiError('BAD_INPUT', 'Reload the page and try again.');
    expect(toUiError(original, notReady)).toBe(original);
  });

  it('says the app is setting up when the database has no tables yet', () => {
    const e = toUiError(new Error('no tables'), notReady);
    expect(e.message).toBe(`SETTING_UP: ${SETTING_UP_TEXT}`);
    expect(SETTING_UP_TEXT).toBe('Setting up. Try again in a minute.');
  });

  it('never shows a raw error: anything else is INTERNAL with a fixed text, and the original goes to the log', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const e = toUiError(new Error('ER_NO_SUCH_TABLE select * from ledger where account=acc-123'), notReady);
    expect(e.message).toBe(`INTERNAL: ${INTERNAL_TEXT}`);
    expect(e.message).not.toContain('acc-123');
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('turns a thrown non-Error value into INTERNAL too, without throwing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(toUiError('boom', notReady).code).toBe('INTERNAL');
    expect(toUiError(undefined, () => { throw new Error('detector broke'); }).code).toBe('INTERNAL');
  });

  it('is read by the frontend as the same text, even when Forge wraps the message', () => {
    const e = toUiError(new PanelError('NOT_QUEUED'), notReady);
    const asSeenByBridge = new Error(`There was an error invoking the function - ${e.message}`);
    expect(hasCode(asSeenByBridge, 'NOT_QUEUED')).toBe(true);
    expect(errorText(asSeenByBridge)).toBe("Your answer is saved, but the check didn't start. Try again.");
  });
});
