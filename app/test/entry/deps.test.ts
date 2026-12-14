import { vi, describe, expect, it } from 'vitest';

// @forge/llm looks for the Forge runtime when imported (src/adapters/forge/llm.ts imports it): outside Forge it is mocked
vi.mock('@forge/llm', () => ({ chat: vi.fn(), list: vi.fn() }));
import { requestEvaluation } from '../../src/app/evaluateEpic';
import { EVALUATION_PAUSED } from '../../src/core/ai/models';
import { ADAPTERS, makeDeps, systemClock, type Adapters } from '../../src/entry/deps';
import { makeForgeGraph } from '../../src/adapters/forge/graph';
import { makeFakes } from '../fakes';

describe('systemClock', () => {
  it('now() is an ISO 8601 date in UTC, like every date in the app', () => {
    const now = systemClock.now();
    expect(now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Math.abs(Date.parse(now) - Date.now())).toBeLessThan(5_000);
  });

  it('newId() never repeats', () => {
    const ids = new Set(Array.from({ length: 500 }, () => systemClock.newId()));
    expect(ids.size).toBe(500);
  });
});

describe('makeDeps: Deps with the Forge adapters, plus core', () => {
  function fakeAdapters(): Adapters {
    const f = makeFakes();
    return { llm: () => f.llm, jira: () => f.jira, store: () => f.store, queue: () => f.queue, graph: () => f.graph };
  }

  it('puts each adapter on its port and the system clock', () => {
    const a = fakeAdapters();
    const d = makeDeps(a);
    expect(d.llm).toBe(a.llm());
    expect(d.jira).toBe(a.jira());
    expect(d.store).toBe(a.store());
    expect(d.queue).toBe(a.queue());
    expect(d.graph).toBe(a.graph());
    expect(d.clock).toBe(systemClock);
  });

  it('ties core to the real requestEvaluation and to EVALUATION_PAUSED of models.ts', () => {
    const d = makeDeps(fakeAdapters());
    expect(d.core.requestEvaluation).toBe(requestEvaluation);
    expect(d.core.evaluationPaused).toBe(EVALUATION_PAUSED);
  });

  it('uses the Forge adapters by default', () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual(['graph', 'jira', 'llm', 'queue', 'store']);
    expect(ADAPTERS.graph).toBe(makeForgeGraph);
  });
});
