// Resolvers of the global page (jira:globalPage): Ledger, Section G, confirm, freeze, export and load the sample data.
// Each use case checks its own "who can do what" rule
// (access.ts); only the listed fields pass through here, never anything else the browser sends.
import type { Mode } from '../../core/types';
import { confirmComponent, withdrawComponent } from '../../app/confirm';
import { exportCsv, freezeYear, refreshHours } from '../../app/freeze';
import { getJob, startSeed } from '../../app/seedSample';
import { getBreakdown, getLedgerView, getSectionGView, listProjects } from '../../app/views';
import { pick, type Payload, type ResolverCall } from './kit';

type Period = { mode: Mode; fiscalYear: number };
const period = (p: Payload) => pick(p, ['mode', 'fiscalYear']) as Period;

export const PAGE_RESOLVERS: Record<string, ResolverCall> = {
  getLedgerView: (d, v, p) => getLedgerView(d, v, pick(p, ['mode']) as { mode?: Mode }),
  confirmComponent: (d, v, p) => confirmComponent(d, v, pick(p, ['epic', 'inputHash', 'name', 'type49d', 'software49e']) as Parameters<typeof confirmComponent>[2]),
  withdrawComponent: (d, v, p) => withdrawComponent(d, v, pick(p, ['epic', 'reason']) as { epic: string; reason: string }),
  getSectionGView: (d, v, p) => getSectionGView(d, v, pick(p, ['mode', 'fiscalYear']) as { mode?: Mode; fiscalYear?: number }),
  getBreakdown: (d, v, p) => getBreakdown(d, v, pick(p, ['epic', 'fiscalYear']) as { epic: string; fiscalYear: number }),
  refreshHours: (d, v, p) => refreshHours(d, v, period(p)),
  freezeYear: (d, v, p) => freezeYear(d, v, pick(p, ['mode', 'fiscalYear', 'freezeSha']) as Period & { freezeSha: string }),
  exportCsv: (d, v, p) => exportCsv(d, v, period(p)),
  listProjects: (d, v) => listProjects(d, v, {}),
  startSeed: (d, v, p) => startSeed(d, v, pick(p, ['projectKey']) as { projectKey: string }),
  getJob: (d, v, p) => getJob(d, v, pick(p, ['jobId']) as { jobId: number }),
};
