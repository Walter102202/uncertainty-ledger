// Server errors arrive as `CODE: text` (src/entry/errors.ts). The person sees a fixed text,
// never the raw error. Only BAD_INPUT and SAMPLE_ELSEWHERE show the server text, which says what to fix.

const TEXTS: [code: string, text: string][] = [
  ['TABLE_CHANGED', 'The table changed. Review it again.'],
  ['NOT_CONFIRMABLE', 'Only a project with proof on file can be confirmed.'],
  ['NO_EPIC_TYPE', 'Pick a Jira software project: sample data needs the Epic work type.'],
  ['FORBIDDEN', 'You don\'t have permission to do this.'],
  ['STALE', 'This project changed. Review it again.'],
  // access.ts (MSG)
  ['BUSY', 'Evaluation running. Try again.'],
  ['HOURS_RUNNING', 'Hours are still being read. Try again in a moment.'],
  // Save answer (answerQuestion.ts): the same texts as PanelError.
  ['IN_PROGRESS', 'Your answer is still being saved. Try again in a moment.'],
  ['OP_REUSED', 'Your answer changed while it was being saved. Save it again.'],
  ['NOT_QUEUED', "Your answer is saved, but the check didn't start. Try again."],
  ['NO_OPEN_QUESTION', 'There is no open question on this ticket.'],
  ['CANNOT_COMMENT', "You don't have permission to comment on this ticket."],
  ['BAD_TEXT', 'Write an answer of 1 to 5000 characters.'],
  ['NOT_FOUND', 'This ticket was not found, or you cannot see it.'],
  // The resolver boundary (src/entry/errors.ts): database not migrated yet, and any other error
  ['SETTING_UP', 'Setting up. Try again in a minute.'],
  ['INTERNAL', 'Something went wrong. Try again.'],
];

/** Codes whose text depends on the case (which field to fix, where the sample data is): the server text is shown. */
const SERVER_TEXT: [code: string, fallback: string][] = [
  ['BAD_INPUT', 'Reload the page and try again.'],
  ['SAMPLE_ELSEWHERE', 'Sample data is already loaded in another project.'],
];

export const GENERIC_ERROR = 'Something went wrong. Try again.';

/** Does the error carry this code in its message? */
export function hasCode(e: unknown, code: string): boolean {
  return e instanceof Error && new RegExp(`\\b${code}\\b`).test(e.message);
}

export function errorText(e: unknown): string {
  for (const [code, fallback] of SERVER_TEXT) {
    if (!hasCode(e, code)) continue;
    const text = new RegExp(`\\b${code}: (.+)$`, 's').exec((e as Error).message)?.[1]?.trim();
    return text || fallback;
  }
  for (const [code, text] of TEXTS) if (hasCode(e, code)) return text;
  return GENERIC_ERROR;
}
