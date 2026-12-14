// What the AI is expected to decide on the sample data, and the six epics built to test it.
// Answers are tested the way the judge will see them: written by another person (not the sample's engineer)
// and dated after the sample's last release.
// Used by the earlier offline AI test and by the regression's 'sample' suite.
//
// plannerVideoSequence (2026-12-13): the path of the video and of the judge's instructions, as is. The app asks,
// the vague answer arrives, the app asks again, the real answer arrives, and the ticket has the pull request
// linked through Teamwork Graph. That day, in the recording, Haiku left the epic at needs_answer: it took the date of the
// answer (December 2026) as work after release 2.0. The test with the answer alone did not show it.
import type { EpicSnapshot, LinkedItem, Person, Verdict } from '../types';
import { PARCELWISE, sampleKey, sampleToSnapshot } from './parcelwise';

export const SAMPLE_EXPECTATIONS = {
  planner: 'needs_answer', chat: 'routine', eta: 'proof_on_file',
  plannerAfterSampleAnswer: 'proof_on_file', plannerAfterVagueAnswer: 'needs_answer',
  plannerVideoSequence: 'proof_on_file',
} as const satisfies Record<string, Verdict>;

export type SampleExpectation = keyof typeof SAMPLE_EXPECTATIONS;

/** Who answers in the test: a real person on the site, not one from the sample data. */
export const SAMPLE_REVIEWER: Person = { key: 'reviewer:demo', name: 'Demo Reviewer' };
export const SAMPLE_ANSWER_DATE = '2027-01-15T15:00:00Z';

/** The app, as author of its questions */
const APP: Person = { key: 'app:uncertainty-ledger', name: 'Uncertainty Ledger' };

const answered = (body: string): EpicSnapshot =>
  sampleToSnapshot('planner', [{ issueRef: PARCELWISE.answerIssueRef, author: SAMPLE_REVIEWER, created: SAMPLE_ANSWER_DATE, body }]);

/** The video path: question, vague answer, another question, real answer. Dates from the day of the recording */
function videoSequence(): EpicSnapshot {
  const key = sampleKey(PARCELWISE.answerIssueRef);
  const ask = (qs: string[]) => [
    `@${SAMPLE_REVIEWER.name} A few questions for the R&D credit record:`, ...qs, 'Your answer is saved as dated proof for the R&D credit.',
  ].join('\n\n');
  const firstAsk = `In ${key} you wrote "tried a few things, the obvious ones didn't help much". Which standard approach did you try first, and why did it not reach the 2-minute target at 10k stops?`;
  const ref = PARCELWISE.answerIssueRef;
  return sampleToSnapshot('planner', [
    { issueRef: ref, author: APP, created: '2026-12-13T19:40:00Z', byApp: true,
      body: ask([firstAsk, `In ${key}, what was still unknown when this work started: could any approach plan 10k stops in under 2 minutes with time windows respected?`]) },
    { issueRef: ref, author: SAMPLE_REVIEWER, created: '2026-12-13T19:41:00Z', body: PARCELWISE.vagueAnswer },
    { issueRef: ref, author: APP, created: '2026-12-13T19:41:30Z', byApp: true,
      body: ask([firstAsk, `In ${key} you wrote "${PARCELWISE.vagueAnswer}". Which alternatives did you try, and how did you compare them?`]) },
    { issueRef: ref, author: SAMPLE_REVIEWER, created: '2026-12-13T19:43:00Z', body: PARCELWISE.sampleAnswer },
  ]);
}

/** The pull request Teamwork Graph brings for the answer's ticket, as on the demo site */
function videoLinks(): LinkedItem[] {
  const key = sampleKey(PARCELWISE.answerIssueRef);
  return [{
    issue: key, kind: 'pull_request', id: 'pr-1', title: `${key} Split the day into time-window clusters`, state: 'OPEN',
    detail: null, url: null, author: null, date: '2026-12-12T23:30:00Z',
  }];
}

export function sampleRegressionCases(): { name: SampleExpectation; expected: Verdict; snapshot: EpicSnapshot; links: LinkedItem[] }[] {
  const snapshots: Record<SampleExpectation, EpicSnapshot> = {
    planner: sampleToSnapshot('planner'),
    chat: sampleToSnapshot('chat'),
    eta: sampleToSnapshot('eta'),
    plannerAfterSampleAnswer: answered(PARCELWISE.sampleAnswer),
    plannerAfterVagueAnswer: answered(PARCELWISE.vagueAnswer),
    plannerVideoSequence: videoSequence(),
  };
  return (Object.keys(SAMPLE_EXPECTATIONS) as SampleExpectation[]).map((name) => ({
    name, expected: SAMPLE_EXPECTATIONS[name], snapshot: snapshots[name], links: name === 'plannerVideoSequence' ? videoLinks() : [],
  }));
}
