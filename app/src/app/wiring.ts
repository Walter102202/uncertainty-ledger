// What the app's use cases receive injected.
//
// Exact shape:
//   interface D2Core {
//     requestEvaluation(d: Deps, epicKey: string, reason: EvalReason, delaySeconds: number): Promise<boolean>;  // app/evaluateEpic.ts
//     evaluationPaused: boolean;                                                                              // EVALUATION_PAUSED from core/ai/models.ts
//   }
//   type AppDeps = Deps & { core: D2Core }   // every use case that takes it: (d: AppDeps, v: Viewer, args)
//
// When wiring, the entry point (src/entry) builds: { ...deps, core: { requestEvaluation, evaluationPaused: EVALUATION_PAUSED } }.
// In tests, testCore() in test/app/world.ts provides stand-ins.
// What already existed when these use cases were written (Section G, the ledger chain, PARCELWISE) is imported
// directly from src/core: it does not need injecting, and the tests use the real functions.
import type { Deps } from '../ports';
import type { EvalReason } from '../core/types';

export interface D2Core {
  /** requestEvaluation from app/evaluateEpic.ts */
  requestEvaluation(d: Deps, epicKey: string, reason: EvalReason, delaySeconds: number): Promise<boolean>;
  /** EVALUATION_PAUSED from core/ai/models.ts */
  evaluationPaused: boolean;
}

export type AppDeps = Deps & { core: D2Core };
