// What the UI asks the server: one entry per resolver, with their exact names
// and arguments. No @forge/bridge here, so it can be tested in Vitest; the real connection is in bridge.ts.
import type {
  AdminView, Breakdown, Component, Diagnostics, Job, LedgerView, LinkedItem, Mode, PanelView, Rate, RegressionReport, SectionGView, Settings, Suite,
} from '../../core/types';

export interface ProjectOption { key: string; name: string; hasEpicType: boolean }
export type Empty = Record<string, never>;
/** getRegression returns RegressionReport plus the progress and the detail of each case (RegressionDetail in src/app/regression.ts).
 *  The UI does not read the detail: it copies it whole into the JSON. */
export type RegressionDetail = RegressionReport & { startedAt: string; planned: number; completed: number; items: unknown[] };
export interface SelfTestResult { name: string; ok: boolean; error?: string }

/** Signature of each resolver. The server can use it with `makeInvoke`/`Resolver` so the two sides do not drift apart. */
export interface Resolvers {
  getPanelView(a: { issueKey: string }): PanelView;
  saveAnswer(a: { issueKey: string; text: string; opId: string }): { ledgerId: number };
  evaluateNow(a: { issueKey: string }): { queued: boolean };
  loadLinkedEvidence(a: { issueKey: string }): LinkedItem[] | 'unavailable';
  getLedgerView(a: { mode?: Mode }): LedgerView;
  confirmComponent(a: { epic: string; inputHash: string; name?: string; type49d?: Component['type49d']; software49e?: Component['software49e'] }): { ok: true };
  withdrawComponent(a: { epic: string; reason: string }): { ok: true };
  getSectionGView(a: { mode?: Mode; fiscalYear?: number }): SectionGView;
  getBreakdown(a: { epic: string; fiscalYear: number }): Breakdown;
  refreshHours(a: { mode: Mode; fiscalYear: number }): { jobId: number };
  freezeYear(a: { mode: Mode; fiscalYear: number; freezeSha: string }): { id: number; sha256: string; pending: SectionGView['pending'] };
  exportCsv(a: { mode: Mode; fiscalYear: number }): { filename: string; csv: string };
  listProjects(a: Empty): ProjectOption[];
  startSeed(a: { projectKey: string }): { jobId: number };
  getJob(a: { jobId: number }): Job;
  getAdminView(a: Empty): AdminView;
  saveSettings(a: Partial<Settings>): { ok: true };
  saveRates(a: Rate[]): { ok: true };
  // diagnostics: admins only and only with UL_DIAGNOSTICS=1
  getDiagnostics(a: Empty): Diagnostics;
  startRegression(a: { model: string; runs: number; prompt: 'original' | 'v2'; suite: Suite }): { jobId: number };
  getRegression(a: { jobId: number }): RegressionDetail;
  storeSelfTest(a: Empty): SelfTestResult[];
}

export type Call = (name: keyof Resolvers, payload: object) => Promise<unknown>;
type Api = { [K in keyof Resolvers]: (...a: Parameters<Resolvers[K]> extends [Empty] ? [] : Parameters<Resolvers[K]>) => Promise<ReturnType<Resolvers[K]>> };

export function makeApi(call: Call): Api {
  const c = <K extends keyof Resolvers>(name: K) =>
    (payload: object = {}) => call(name, payload) as Promise<ReturnType<Resolvers[K]>>;
  return {
    getPanelView: c('getPanelView'),
    saveAnswer: c('saveAnswer'),
    evaluateNow: c('evaluateNow'),
    loadLinkedEvidence: c('loadLinkedEvidence'),
    getLedgerView: c('getLedgerView'),
    confirmComponent: c('confirmComponent'),
    withdrawComponent: c('withdrawComponent'),
    getSectionGView: c('getSectionGView'),
    getBreakdown: c('getBreakdown'),
    refreshHours: c('refreshHours'),
    freezeYear: c('freezeYear'),
    exportCsv: c('exportCsv'),
    listProjects: () => c('listProjects')({}),
    startSeed: c('startSeed'),
    getJob: c('getJob'),
    getAdminView: () => c('getAdminView')({}),
    saveSettings: c('saveSettings'),
    saveRates: c('saveRates'),
    getDiagnostics: () => c('getDiagnostics')({}),
    startRegression: c('startRegression'),
    getRegression: c('getRegression'),
    storeSelfTest: () => c('storeSelfTest')({}),
  };
}
