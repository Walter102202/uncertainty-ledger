// Who can do what in the app. Pure functions: they take the Viewer built by the server.
import type { Component, Mode, Settings, Viewer } from '../core/types';

export type ErrorCode =
  | 'FORBIDDEN' | 'NOT_FOUND' | 'BAD_INPUT'
  | 'NOT_CONFIRMABLE' | 'STALE' | 'TABLE_CHANGED'
  | 'NO_EPIC_TYPE' | 'SAMPLE_ELSEWHERE' | 'BUSY' | 'HOURS_RUNNING';

/** Error the UI can show: code to decide on, message to read */
export class AppError extends Error {
  constructor(public code: ErrorCode, message: string) { super(message); this.name = 'AppError'; }
}

export const MSG = {
  forbidden: "You don't have permission to do this.",
  notConfirmable: 'Only a project with proof on file can be confirmed.',
  stale: 'This project changed. Review it again.',
  busy: 'Evaluation running. Try again.',
  hoursRunning: 'Hours are still being read. Try again in a moment.',
  tableChanged: 'The table changed. Review it again.',
  noEpicType: 'Pick a Jira software project: sample data needs the Epic work type.',
  freezeNotFinance: 'Only Jira admins and the finance team can freeze and export the table.',
  freezeMissingProject: "You can't see every project in this table. Ask a Jira admin to freeze it.",
} as const;

export const forbidden = (): AppError => new AppError('FORBIDDEN', MSG.forbidden);

/** Dollar amounts: Jira admin or a person on the finance list */
export function canSeeAmounts(v: Viewer, s: Settings): boolean {
  return v.isAdmin || s.financeAccountIds.includes(v.person.key);
}

export function requireAmounts(v: Viewer, s: Settings): void {
  if (!canSeeAmounts(v, s)) throw forbidden();
}

/** Settings, rates, loading sample data, diagnostics */
export function requireAdmin(v: Viewer): void {
  if (!v.isAdmin) throw forbidden();
}

/** Being an admin does not widen what a person sees: the list of projects Jira lets them see decides */
export function canSeeProject(v: Viewer, projectKey: string): boolean {
  return v.projects.includes(projectKey);
}

export function requireProject(v: Viewer, projectKey: string): void {
  if (!canSeeProject(v, projectKey)) throw forbidden();
}

export function visibleOnly<T extends { projectKey: string }>(v: Viewer, items: T[]): T[] {
  return items.filter((i) => canSeeProject(v, i.projectKey));
}

/** Freeze and export: finance or admin, and only if they can see every project in the table */
export function freezeCheck(v: Viewer, s: Settings, projectKeys: string[]): { ok: boolean; note: string | null } {
  if (!canSeeAmounts(v, s)) return { ok: false, note: MSG.freezeNotFinance };
  if (!projectKeys.every((p) => canSeeProject(v, p))) return { ok: false, note: MSG.freezeMissingProject };
  return { ok: true, note: null };
}

export function requireFreeze(v: Viewer, s: Settings, projectKeys: string[]): void {
  if (!freezeCheck(v, s, projectKeys).ok) throw forbidden();
}

/** In real mode, the real epics of the enabled projects count; in sample mode, the sample ones. They never mix */
export function inScope(c: Component, s: Settings, mode: Mode): boolean {
  if (mode === 'sample') return c.isSample;
  return !c.isSample && s.activeProjects.includes(c.projectKey);
}
