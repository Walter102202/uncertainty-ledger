// What the ticket block shows in each state. Pure logic: the component only renders it.
import type { LinkedItem, PanelView, TestStatus } from '../../core/types';
import { formatDate } from './format';
import { type LozengeTone, type Status, componentStatus } from './labels';

export const POLL_EVERY_MS = 3000;
export const POLL_FOR_MS = 5 * 60 * 1000;

type State = PanelView['state'];

export function isWorking(state: State): boolean {
  return state === 'queued' || state === 'evaluating';
}

/** As soon as an answer is saved, the block switches to Evaluating…: the server has already queued the epic
 *  (answerQuestion), so the next getPanelView says the same. The questions are now answered. */
export function queuedAfterSave(v: PanelView): PanelView {
  return { ...v, state: 'queued', message: null, questions: [] };
}

export function headerLozenge(v: PanelView): Status | null {
  switch (v.state) {
    case 'no_epic':
    case 'inactive_project': return null;
    case 'not_evaluated': return { text: 'Not evaluated', appearance: 'new' };
    case 'paused': return { text: 'Paused', appearance: 'default' };
    case 'budget_day':
    case 'budget_total':
    case 'queued':
    case 'evaluating':
    case 'error': return componentStatus(v.state, v.verdict);
    case 'ready': return componentStatus('idle', v.verdict);
  }
}

export type NoticeTone = 'information' | 'warning' | 'error';
export interface Notice { appearance: NoticeTone; text: string }

/** Fixed texts; the server sends its own in `message`. */
const FALLBACK: Partial<Record<State, Notice>> = {
  no_epic: { appearance: 'information', text: 'This ticket is not part of an epic. Add it to an epic to track proof.' },
  inactive_project: { appearance: 'information', text: 'Uncertainty Ledger is not active in this project. A Jira admin can activate it in the app settings.' },
  not_evaluated: { appearance: 'information', text: 'This epic has not been evaluated yet.' },
  queued: { appearance: 'information', text: 'Evaluating…' },
  evaluating: { appearance: 'information', text: 'Evaluating…' },
  error: { appearance: 'error', text: 'Could not evaluate. Try again.' },
  budget_day: { appearance: 'warning', text: 'Daily evaluation limit reached. It resets tomorrow.' },
  budget_total: { appearance: 'warning', text: 'This site reached its evaluation limit.' },
  paused: { appearance: 'information', text: 'Evaluation is paused.' },
};

export function panelNotice(v: PanelView): Notice | null {
  const fixed = FALLBACK[v.state];
  if (!fixed) return null;
  if (isWorking(v.state)) return fixed;
  return { appearance: fixed.appearance, text: v.message ?? fixed.text };
}

/** The button that requests an evaluation. It never shows where a model call should not be spent. */
export function evaluateAction(v: PanelView): { label: 'Evaluate now' | 'Try again' } | null {
  if (v.state === 'error') return { label: 'Try again' };
  if (v.state === 'ready' || v.state === 'not_evaluated') return { label: 'Evaluate now' };
  return null;
}

export function answerMode(v: PanelView): 'answer' | 'read_only' | 'none' {
  if (v.questions.length === 0) return 'none';
  return v.canAnswer ? 'answer' : 'read_only';
}

export interface TestLine {
  label: string; mark: '✓' | '?' | '–'; appearance: LozengeTone;
  quote: string | null; source: string | null; backedBy: string | null; detail: string | null;
}

const MARKS: Record<TestStatus, { mark: TestLine['mark']; appearance: LozengeTone; empty: string }> = {
  shown: { mark: '✓', appearance: 'success', empty: 'Not written down yet.' },
  missing: { mark: '?', appearance: 'moved', empty: 'Not written down yet.' },
  not_applicable: { mark: '–', appearance: 'default', empty: 'Not applicable.' },
};

export function testLine(t: PanelView['tests'][number]): TestLine {
  const m = MARKS[t.status];
  return {
    label: t.label, mark: m.mark, appearance: m.appearance,
    quote: t.quote, source: t.quote ? t.source : null, backedBy: t.backedBy,
    detail: t.quote ? null : m.empty,
  };
}

const PR_STATES: Record<string, string> = {
  DECLINED: 'Closed without merge', MERGED: 'Merged', OPEN: 'Open', DRAFT: 'Draft',
};
const DEPLOYMENT_STATES: Record<string, string> = {
  SUCCESSFUL: 'Successful', FAILED: 'Failed', IN_PROGRESS: 'In progress', PENDING: 'Pending', ROLLED_BACK: 'Rolled back', CANCELLED: 'Cancelled',
};

/**
 * A graph link on one line. The date stands alone: the graph does not say when a pull request was closed (it is the last
 * update). Deployment: environment, environment type, state and date.
 */
export function linkedItemLine(item: LinkedItem): string {
  if (item.kind === 'team') return `Team: ${item.title}`;
  const parts = item.kind === 'deployment'
    ? [`Deployment: ${item.title}${item.detail ? ` (${item.detail})` : ''}. ${DEPLOYMENT_STATES[item.state] ?? 'State unknown'}`]
    : [`Pull request: ${item.title}. ${PR_STATES[item.state] ?? 'State unknown'}`];
  if (item.date) parts.push(formatDate(item.date));
  if (item.author) parts.push(item.author);
  return parts.join(' · ');
}

export type LinksSection =
  | { kind: 'loading' }
  | { kind: 'message'; text: string }
  | { kind: 'list'; items: { key: string; text: string; url: string | null }[] };

export function linksSection(links: PanelView['links']): LinksSection {
  if (links === 'not_loaded') return { kind: 'loading' };
  if (links === 'unavailable') return { kind: 'message', text: 'Linked evidence is not available on this site.' };
  if (links.length === 0) return { kind: 'message', text: 'No linked pull requests or deployments you can see yet. They show up here once GitHub or Bitbucket is connected to Jira and your account has access to them.' };
  return { kind: 'list', items: links.map((l) => ({ key: l.id, text: linkedItemLine(l), url: l.url })) };
}
