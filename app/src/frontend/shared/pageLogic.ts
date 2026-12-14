// What the page says before any figure: what still needs proof, who it is expected from, and why it matters.
import type { LedgerView, SectionGView } from '../../core/types';
import { formatHours, formatMoney } from './format';
import { waitingProjects } from './sectionGLogic';

type Row = LedgerView['components'][number];

/** The problem sentence, from the problem statement ("depends on memory, and memory fails"). */
export const PROBLEM_LINE = 'R&D credit proof rebuilt months later depends on memory, and memory fails. An answer written today keeps today\'s date.';
const MAX_LISTED = 3;

export interface Headline { appearance: 'information' | 'warning' | 'success'; title: string; lines: string[] }

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** With the real count of open questions. With none open, the answer that arrived is being reviewed. */
function waitingLine(r: Row): string {
  if (r.waitingFor) return `${r.epic} ${r.name}: waiting for ${r.waitingFor}.`;
  if (r.openQuestions === 0) return `${r.epic} ${r.name}: an answer is being checked again.`;
  return `${r.epic} ${r.name}: ${r.openQuestions} open ${plural(r.openQuestions, 'question', 'questions')}.`;
}

function stakeLine(waiting: Row[], g: SectionGView | null): string | null {
  if (!g) return null;
  const questions = waiting.reduce((s, r) => s + r.openQuestions, 0);
  const what = questions > 0
    ? plural(questions, 'this answer', 'these answers')
    : plural(waiting.length, 'this project', 'these projects');
  if (g.canSeeAmounts && g.table.waitingCents !== null && g.table.waitingCents > 0) {
    return `${formatMoney(g.table.waitingCents)} in recorded wages waits on ${what}.`;
  }
  const hours = waitingProjects(g).reduce((s, p) => s + p.hours, 0);
  return hours > 0 ? `${formatHours(hours)} of recorded work wait on ${what}.` : null;
}

function reconfirmLine(rows: Row[]): string | null {
  const n = rows.filter((r) => r.claim === 'confirmed' && r.needsReconfirm).length;
  if (n === 0) return null;
  return `${n} confirmed ${plural(n, 'project', 'projects')} changed after ${plural(n, 'it was', 'they were')} confirmed. Review ${plural(n, 'it', 'them')} and confirm again.`;
}

export function pageHeadline(l: LedgerView, g: SectionGView | null): Headline {
  if (l.setup === 'empty') {
    return {
      appearance: 'information', title: 'Nothing tracked yet',
      lines: [PROBLEM_LINE, l.isAdmin
        ? 'Load sample data below to see it work, or activate projects in the app settings.'
        : 'Ask a Jira admin to load sample data or activate projects.'],
    };
  }
  const live = l.components.filter((r) => r.claim !== 'withdrawn');
  const waiting = live.filter((r) => r.verdict === 'needs_answer');
  const reconfirm = reconfirmLine(live);

  if (waiting.length > 0) {
    const lines = waiting.slice(0, MAX_LISTED).map(waitingLine);
    if (waiting.length > MAX_LISTED) lines.push(`…and ${waiting.length - MAX_LISTED} more.`);
    const stake = stakeLine(waiting, g);
    if (stake) lines.push(stake);
    lines.push(PROBLEM_LINE);
    if (reconfirm) lines.push(reconfirm);
    const n = waiting.length;
    return { appearance: 'warning', title: `${n} ${plural(n, 'project needs', 'projects need')} an answer`, lines };
  }

  const proof = live.filter((r) => r.verdict === 'proof_on_file').length;
  const routine = live.filter((r) => r.verdict === 'routine').length;
  const pending = live.filter((r) => r.verdict === null).length;
  const parts = [
    proof > 0 ? `${proof} with proof on file` : null,
    routine > 0 ? `${routine} routine: not claimed` : null,
    pending > 0 ? `${pending} not evaluated yet` : null,
  ].filter((p): p is string => p !== null);
  const lines = [parts.length > 0 ? `${parts.join(', ')}.` : 'No results yet.'];
  if (reconfirm) lines.push(reconfirm);
  return { appearance: 'success', title: 'No project is waiting on an answer', lines };
}

export type ComponentAction =
  | { kind: 'review'; label: string }
  | { kind: 'text'; text: string }
  | { kind: 'quote'; text: string };

/** The tech lead column in the Ledger tab. */
export function componentAction(r: Row): ComponentAction {
  if (r.claim === 'withdrawn') return { kind: 'text', text: 'Withdrawn' };
  if (r.claim === 'confirmed') {
    if (r.needsReconfirm && r.canConfirm) return { kind: 'review', label: 'Confirm again' };
    return r.canConfirm ? { kind: 'review', label: r.confirmedLabel ?? 'Confirmed' } : { kind: 'text', text: r.confirmedLabel ?? 'Confirmed' };
  }
  switch (r.verdict) {
    case 'needs_answer': return { kind: 'text', text: r.waitingFor ? `Waiting for ${r.waitingFor}` : 'Waiting for an answer' };
    case 'routine': return r.routineQuote ? { kind: 'quote', text: r.routineQuote } : { kind: 'text', text: 'Not claimed' };
    case 'proof_on_file': return r.canConfirm ? { kind: 'review', label: 'Confirm' } : { kind: 'text', text: 'Not confirmed yet' };
    default: return { kind: 'text', text: '—' };
  }
}

/** The form's confirm button: only with proof on file, and only if not confirmed yet or changed since then. */
export function confirmButton(r: Row): 'Confirm' | 'Confirm again' | null {
  if (!r.canConfirm || r.verdict !== 'proof_on_file' || r.inputHash === null) return null;
  if (r.claim === 'confirmed') return r.needsReconfirm ? 'Confirm again' : null;
  return 'Confirm';
}

/** The confirm form starts from what is saved for the project: name, 49(d) and 49(e). */
export function confirmDefaults(r: Row): { name: string; type49d: Row['type49d']; software49e: Row['software49e'] } {
  return { name: r.name, type49d: r.type49d, software49e: r.software49e };
}

/** Takes a project out of the claim, with a reason. Whoever can confirm it can do it. */
export function canWithdraw(r: Row): boolean {
  return r.canConfirm && r.claim !== 'withdrawn';
}

export interface ReviewState {
  row: Row; confirm: { label: 'Confirm' | 'Confirm again' | null; disabled: boolean }; withdrawable: boolean; note: string | null;
}

/** The confirm window reads the project from the latest view, not from the one there was when it opened.
 *  `opened` is the button shown on opening: if the new view no longer allows confirming, it stays visible but off.
 *  null if the project is no longer in the view (the window closes). */
export function reviewState(view: LedgerView, epic: string, opened: 'Confirm' | 'Confirm again' | null): ReviewState | null {
  const row = view.components.find((c) => c.epic === epic);
  if (!row) return null;
  const now = confirmButton(row);
  const lost = now === null && opened !== null;
  return {
    row,
    confirm: { label: now ?? opened, disabled: now === null },
    withdrawable: canWithdraw(row),
    note: lost ? 'This project changed after you opened it. It cannot be confirmed now.' : null,
  };
}

export function showModeSwitch(l: LedgerView): boolean {
  return l.hasSample && l.hasReal;
}
