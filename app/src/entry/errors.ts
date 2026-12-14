// The only error class the UI sees: the message has the code in front, `CODE: text`.
// At the edge it joins PanelError and AppError without changing the use cases.
// The text after the code is always a fixed one, written for the person: never the raw error.
import { AppError } from '../app/access';
import { PanelError } from '../app/answerQuestion';
import { message } from '../app/evaluateEpic';

export const SETTING_UP_TEXT = 'Setting up. Try again in a minute.';
export const INTERNAL_TEXT = 'Something went wrong. Try again.';
export const BAD_REQUEST_TEXT = 'Reload the page and try again.';

export class UiError extends Error {
  constructor(readonly code: string, readonly text: string) {
    super(`${code}: ${text}`);
    this.name = 'UiError';
  }
}

/** Translates what a use case threw. notReady recognizes a database without tables (SQL adapter). Never throws */
export function toUiError(e: unknown, notReady: (e: unknown) => boolean): UiError {
  if (e instanceof UiError) return e;
  if (e instanceof PanelError || e instanceof AppError) return new UiError(e.code, e.message);
  let setup = false;
  try { setup = notReady(e); } catch { /* carries on as an internal error */ }
  if (setup) return new UiError('SETTING_UP', SETTING_UP_TEXT);
  console.error(`resolver error: ${message(e)}`);
  return new UiError('INTERNAL', INTERNAL_TEXT);
}
