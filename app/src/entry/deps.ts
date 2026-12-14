// Builds Deps with the Forge adapters, plus what the use cases receive injected.
// It is built on each invocation: the adapters read the session (asUser) of the current invocation, and an instance
// kept between invocations could cross sessions.
import { randomUUID } from 'node:crypto';
import { makeForgeGraph } from '../adapters/forge/graph';
import { makeForgeJira } from '../adapters/forge/jira';
import { makeForgeLlm } from '../adapters/forge/llm';
import { makeForgeQueue } from '../adapters/forge/queue';
import { makeForgeStore } from '../adapters/forge/store';
import { requestEvaluation } from '../app/evaluateEpic';
import type { AppDeps } from '../app/wiring';
import { EVALUATION_PAUSED } from '../core/ai/models';
import type { Clock, GraphPort, JiraPort, LlmPort, QueuePort, StorePort } from '../ports';

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
  newId: () => randomUUID(),
};

export interface Adapters {
  llm: () => LlmPort; jira: () => JiraPort; store: () => StorePort; queue: () => QueuePort; graph: () => GraphPort;
}
export const ADAPTERS: Adapters = { llm: makeForgeLlm, jira: makeForgeJira, store: makeForgeStore, queue: makeForgeQueue, graph: makeForgeGraph };

export function makeDeps(a: Adapters = ADAPTERS): AppDeps {
  return {
    llm: a.llm(), jira: a.jira(), store: a.store(), queue: a.queue(), graph: a.graph(), clock: systemClock,
    core: { requestEvaluation, evaluationPaused: EVALUATION_PAUSED },
  };
}
