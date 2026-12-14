// Labels and colors shared by the ticket block and the page.
import type { Component, IssueRole, Verdict } from '../../core/types';

/** The `appearance` values of the UI Kit Lozenge that the app uses. */
export type LozengeTone = 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';
export interface Status { text: string; appearance: LozengeTone }

export const SAMPLE_NOTICE = 'Sample data: authors and dates simulated';

export function verdictStatus(v: Verdict | null): Status {
  switch (v) {
    case 'proof_on_file': return { text: 'Proof on file', appearance: 'success' };
    case 'needs_answer': return { text: 'Needs an answer', appearance: 'moved' };
    case 'routine': return { text: 'Routine: not claimed', appearance: 'default' };
    default: return { text: 'Not evaluated', appearance: 'new' };
  }
}

/** Status of a project on the page: a running job wins over the saved result. */
export function componentStatus(state: Component['state'], verdict: Verdict | null): Status {
  switch (state) {
    case 'queued':
    case 'evaluating': return { text: 'Evaluating…', appearance: 'inprogress' };
    case 'error': return { text: 'Could not evaluate', appearance: 'removed' };
    case 'budget_day':
    case 'budget_total': return { text: 'Limit reached', appearance: 'default' };
    default: return verdictStatus(verdict);
  }
}

export function roleLabel(role: IssueRole): string {
  return role === 'research' ? 'Research' : role === 'support' ? 'Support' : 'Excluded';
}
