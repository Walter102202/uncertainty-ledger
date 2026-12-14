// Fakes for every port, for the tests.
//
//   const f = makeFakes();                       // f works as Deps
//   f.jira.setEpic(caseSnapshot('caso-08'));     // the epic getEpicSnapshot will read
//   f.llm.returns(args);                         // what the model will return
//   await evaluateEpic(f, 'PW-1500', 'manual');
//   f.store.state.ledger / f.queue.messages / f.jira.questionComments / f.llm.calls   // what happened
//   f.clock.advance({ minutes: 16 });            // time only moves by hand
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Deps } from '../../src/ports';
import type { EpicSnapshot, FrozenCase, IssueSnap, Viewer } from '../../src/core/types';
import { caseToSnapshot } from '../../src/core/ai/cases';
import { FakeClock } from './clock';
import { FakeGraph } from './graph';
import { DEFAULT_USER, FakeJira } from './jira';
import { FakeLlm } from './llm';
import { FakeQueue } from './queue';
import { FakeStore } from './store';

export { FakeClock, DEFAULT_NOW } from './clock';
export type { Span } from './clock';
export { FakeGraph } from './graph';
export { FakeJira, APP_PERSON, DEFAULT_USER } from './jira';
export type { PostedAnswer, PostedQuestion, ProjectInfo } from './jira';
export { FakeLlm, DEFAULT_TOKENS } from './llm';
export type { RunRequest, TextRequest, Tokens } from './llm';
export { FakeQueue } from './queue';
export type { Pushed } from './queue';
export { FakeStore, USAGE_CAPS, EMPTY_SETTINGS, newComponent } from './store';
export type { FakeStoreState, StoredEvaluation, UsageBucket } from './store';
export { Faults } from './faults';
export type { FaultPlan } from './faults';
export { GENESIS, contentHash, rowHash } from './ledgerHash';

export type Fakes = Deps & { llm: FakeLlm; jira: FakeJira; store: FakeStore; queue: FakeQueue; graph: FakeGraph; clock: FakeClock };

/** All the fakes, with one shared clock (FakeJira uses it to date comments) */
export function makeFakes(o: { now?: string } = {}): Fakes {
  const clock = new FakeClock(o.now);
  return { clock, llm: new FakeLlm(), jira: new FakeJira(clock), store: new FakeStore(), queue: new FakeQueue(), graph: new FakeGraph() };
}

// ---- data builders

/** A ticket with default values: id `id-<key>`, type Story, no comments or hours */
export function issueSnap(key: string, over: Partial<IssueSnap> = {}): IssueSnap {
  return {
    id: `id-${key}`, key, type: 'Story', summary: `Summary of ${key}`, description: '', labels: [], components: [],
    status: over.done ? 'Done' : 'In Progress', done: false, created: '2026-01-10T00:00:00.000Z', resolved: null, fixVersions: [],
    assignee: null, comments: [], worklogs: [], descriptionSource: { author: null, date: null }, ...over,
  };
}

/** An epic with its tickets. The project is the key prefix */
export function epicSnapshot(epicKey: string, issues: IssueSnap[], over: Partial<EpicSnapshot> = {}): EpicSnapshot {
  return {
    projectKey: epicKey.split('-')[0] ?? epicKey, isSample: false, company: null, hoursRead: true, releases: [],
    epic: issueSnap(epicKey, { type: 'Epic', summary: `Epic ${epicKey}` }), issues, ...over,
  };
}

/** An explicit Viewer for the use cases that take one. By default: not an admin, and sees no project */
export function makeViewer(over: Partial<Viewer> = {}): Viewer {
  return { person: DEFAULT_USER, isAdmin: false, projects: [], ...over };
}

/** A frozen case as is (src/regression/cases/<id>.json), for example 'caso-08' */
export function loadCase(id: string): FrozenCase {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/regression/cases/${id}.json`, import.meta.url)), 'utf8')) as FrozenCase;
}

/** A frozen case as an EpicSnapshot (caseToSnapshot) */
export function caseSnapshot(id: string): EpicSnapshot {
  return caseToSnapshot(loadCase(id));
}
