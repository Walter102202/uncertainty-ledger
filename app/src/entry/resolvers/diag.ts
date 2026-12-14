// Diagnostics resolvers (admin page): getDiagnostics, startRegression, getRegression, storeSelfTest.
// They only really exist if the Forge variable UL_DIAGNOSTICS is 1, and only for Jira admins.
// With the variable off they answer FORBIDDEN to everyone: so no judge's site can spend on the model from here.
import { AppError, MSG, requireAdmin } from '../../app/access';
import { runStoreSelfTest } from '../../adapters/forge/selfTest';
import { diagnosticsOn, getDiagnostics, getRegression, startRegression, type DiagDeps } from '../../app/regression';
import { BAD_REQUEST_TEXT, UiError } from '../errors';
import { pick, type ResolverCall } from './kit';

export interface DiagOps {
  getDiagnostics: typeof getDiagnostics;
  startRegression: typeof startRegression;
  getRegression: typeof getRegression;
  runStoreSelfTest: typeof runStoreSelfTest;
}
export const DIAG_OPS: DiagOps = { getDiagnostics, startRegression, getRegression, runStoreSelfTest };

/** The self-test runs about 400 statements, 4 at a time: it stops at 20 s to answer within a resolver's 25 s */
export const SELF_TEST_DEADLINE_MS = 20_000;
export const SELF_TEST_CONCURRENCY = 4;

/**
 * On for one site only: exactly UL_DIAGNOSTICS=1 and UL_DIAGNOSTICS_SITE equal to the cloudId of the calling installation.
 * Forge variables are per environment, and other sites can install the same environment: without the second one, an admin
 * of any of them could run paid regressions. They are set with `forge variables set -e <environment> …` and another
 * `forge deploy -e <environment>` (CLI 16.1 warns that the change does not apply to existing deployments).
 */
export function diagnosticsEnabledFor(cloudId: string | null, env: Record<string, string | undefined> = process.env): boolean {
  return diagnosticsOn(env) && typeof cloudId === 'string' && cloudId !== '' && env.UL_DIAGNOSTICS_SITE === cloudId;
}

/** enabled receives the session's cloudId (from installContext); with false, everything answers FORBIDDEN, storeSelfTest included */
export function diagResolvers(o: { enabled: (cloudId: string | null) => boolean; ops?: DiagOps }): Record<string, ResolverCall> {
  const ops = o.ops ?? DIAG_OPS;
  type DiagCall = (d: DiagDeps, v: Parameters<ResolverCall>[1], p: Parameters<ResolverCall>[2]) => Promise<unknown>;
  const gate = (run: DiagCall): ResolverCall => async (d, v, p, s) => {
    if (!o.enabled(s.cloudId)) throw new AppError('FORBIDDEN', MSG.forbidden);
    requireAdmin(v);
    return run({ ...d, diagnosticsEnabled: true }, v, p);
  };
  return {
    getDiagnostics: gate((d, v) => ops.getDiagnostics(d, v)),
    startRegression: gate((d, v, p) => ops.startRegression(d, v, pick(p, ['model', 'runs', 'prompt', 'suite']) as Parameters<DiagOps['startRegression']>[2])),
    getRegression: gate((d, v, p) => {
      if (typeof p.jobId !== 'number') throw new UiError('BAD_INPUT', BAD_REQUEST_TEXT);
      return ops.getRegression(d, v, p.jobId);
    }),
    storeSelfTest: gate((d) => ops.runStoreSelfTest(d.store, undefined, { concurrency: SELF_TEST_CONCURRENCY, deadlineMs: SELF_TEST_DEADLINE_MS })),
  };
}
