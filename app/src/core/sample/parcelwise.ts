// Sample data: three epics from Parcelwise Inc., the fictional company of frozen case 08.
// It is the first thing the judge sees: an epic with the proof written down (eta), one waiting for the engineer's
// answer (planner) and a routine one with the R&D label (chat).
//   planner: frozen case 08 as is (tickets, comments, versions, dates and hours per ticket). What is simulated
//            is who logged each hour and when.
//   chat:    frozen case 02 moved to Parcelwise: a vendor's SDK used as its guide says.
//   eta:     the pattern of frozen case 07: the known method, measured and documented as not enough, and
//            the team's own alternatives measured against a test set.
// The texts do not name ticket keys: Jira assigns them on load. People and company are fictional.
// Every person has key 'sample:<slug>', so the sample data never mixes with real people or rates.
// reporter: who wrote the description when the ticket was created (simulated, like the comment authors).
import type { CommentSnap, EpicSnapshot, IssueSnap, Person, Rate, SampleDataset, SampleEpic, SampleIssue, WorklogSnap } from '../types';

export const SAMPLE_NOTICE = 'Sample data: authors and dates simulated';

const BEN: Person = { key: 'sample:ben-okoro', name: 'Ben Okoro' };          // optimization engineer
const SARA: Person = { key: 'sample:sara-whitcombe', name: 'Sara Whitcombe' }; // engineering manager
const LENA: Person = { key: 'sample:lena-marsh', name: 'Lena Marsh' };        // data scientist
const DIEGO: Person = { key: 'sample:diego-arana', name: 'Diego Arana' };     // backend engineer
const TOMAS: Person = { key: 'sample:tomas-reyes', name: 'Tomas Reyes' };     // frontend engineer
const LEAH: Person = { key: 'sample:leah-moreno', name: 'Leah Moreno' };      // QA

const rate = (p: Person, dollars: number, rateClass: Rate['rateClass']): Rate =>
  ({ person: p.key, name: p.name, hourlyCostCents: dollars * 100, rateClass });
const say = (author: Person, created: string, body: string) => ({ author, created, body });
const log = (author: Person, started: string, hours: number) => ({ author, started, hours });

// ---- planner: frozen case 08
const planner: SampleEpic = {
  ref: 'planner',
  summary: 'Planner speed for 10k-stop days',
  description: '2.0 is sold to two new customers with 6-10k stops/day. The current planner takes 14+ min on 5k stops and times out (15 min limit) on anything bigger. Dispatchers need a plan in under 2 minutes at 10k stops, with time windows and vehicle capacities respected.',
  reporter: SARA,
  labels: ['perf', 'planner'],
  fixVersions: ['2.0'],
  created: '2026-04-06T13:30:00Z',
  resolved: '2026-08-28T20:00:00Z',
  issues: [
    {
      ref: 'planner-profile', type: 'Task',
      summary: 'Profile planner on 5k stop dataset',
      description: 'Use the Coastal Foods sample day (5,120 stops, 61 vehicles).',
      reporter: BEN,
      labels: ['perf'], fixVersions: [],
      created: '2026-04-07T13:10:00Z', resolved: '2026-04-09T20:30:00Z',
      comments: [say(BEN, '2026-04-09T20:15:00Z', '~80% of the time is in the local search moves, distance matrix is fine.')],
      worklogs: [log(BEN, '2026-04-07T13:30:00Z', 5), log(BEN, '2026-04-08T13:30:00Z', 5), log(BEN, '2026-04-09T13:30:00Z', 2)],
    },
    {
      ref: 'planner-rewrite', type: 'Story',
      summary: 'Rewrite planner core',
      description: 'Whatever it takes to get under 2 min at 10k stops.',
      reporter: SARA,
      labels: ['perf', 'planner'], fixVersions: ['2.0'],
      created: '2026-04-13T13:00:00Z', resolved: '2026-06-26T21:00:00Z',
      comments: [
        say(BEN, '2026-05-15T19:40:00Z', "tried a few things, the obvious ones didn't help much"),
        say(BEN, '2026-06-26T18:05:00Z', 'new approach in PR #2231. 5k: 14 min -> 50 s. 10k: 1m48s.'),
        say(SARA, '2026-06-26T18:30:00Z', 'huge'),
      ],
      worklogs: [
        log(BEN, '2026-04-13T14:00:00Z', 24), log(BEN, '2026-04-27T13:00:00Z', 24), log(BEN, '2026-05-11T13:00:00Z', 22),
        log(SARA, '2026-05-18T15:00:00Z', 8),
        log(BEN, '2026-05-25T13:00:00Z', 22), log(BEN, '2026-06-08T13:00:00Z', 24), log(BEN, '2026-06-22T13:00:00Z', 16),
        log(SARA, '2026-06-24T15:00:00Z', 8),
      ],
    },
    {
      ref: 'planner-validate', type: 'Task',
      summary: 'Validate plan quality vs old planner',
      description: "Make sure we didn't trade quality for speed.",
      reporter: SARA,
      labels: ['planner'], fixVersions: ['2.0'],
      created: '2026-06-29T13:00:00Z', resolved: '2026-07-10T20:00:00Z',
      comments: [say(BEN, '2026-07-10T19:30:00Z', 'on Q1 customer data total route km within 1% of the old planner, no time window violations. looks good')],
      worklogs: [log(LEAH, '2026-06-30T13:00:00Z', 6), log(LEAH, '2026-07-07T13:00:00Z', 4), log(BEN, '2026-07-09T13:00:00Z', 6)],
    },
    {
      ref: 'planner-capacity', type: 'Bug',
      summary: 'Planner ignores capacity on multi-depot plans',
      description: 'Vehicles from depot 2 get loaded over capacity.',
      reporter: LEAH,
      labels: ['planner'], fixVersions: ['2.0'],
      created: '2026-07-13T14:00:00Z', resolved: '2026-07-15T19:00:00Z',
      comments: [say(BEN, '2026-07-15T18:45:00Z', 'missing check after the rewrite, fixed + test')],
      worklogs: [log(BEN, '2026-07-14T13:00:00Z', 6), log(BEN, '2026-07-15T13:00:00Z', 3)],
    },
    {
      ref: 'planner-progress', type: 'Task',
      summary: 'Planner progress bar in dispatch UI',
      description: 'Show % done while the plan runs.',
      reporter: TOMAS,
      labels: [], fixVersions: ['2.0'],
      created: '2026-07-20T13:00:00Z', resolved: '2026-07-24T20:00:00Z',
      comments: [],
      worklogs: [log(TOMAS, '2026-07-22T13:00:00Z', 7)],
    },
  ],
};

// ---- chat: frozen case 02 at Parcelwise. The label says R&D; the comments say routine.
const chat: SampleEpic = {
  ref: 'chat',
  summary: 'Driver chat',
  description: "Dispatchers keep asking to reach drivers from Dispatch instead of calling their personal phones. Research the best way to add real-time chat and calls between the dispatch web app and the driver app, prototype it and ship it in 1.10. Needs to work on drivers' phones on bad connections.",
  reporter: SARA,
  labels: ['R&D', 'driver-app'],
  fixVersions: ['1.10'],
  created: '2026-01-12T14:00:00Z',
  resolved: '2026-04-17T20:00:00Z',
  issues: [
    {
      ref: 'chat-vendors', type: 'Task',
      summary: 'Compare chat and calling SDK vendors',
      description: 'Shortlist: Meetwire, CallBridge, Vyra. Criteria: price per participant-minute, React SDK, mobile web support, chat and calls in one SDK, call recording off by default.',
      reporter: SARA,
      labels: ['R&D'], fixVersions: [],
      created: '2026-01-13T14:30:00Z', resolved: '2026-01-23T21:00:00Z',
      comments: [
        say(TOMAS, '2026-01-20T19:00:00Z', "Built the hello-world call from each vendor's quickstart. Meetwire: no mobile web support on the plan we can afford. Vyra: good call quality but no text chat, we'd have to build it. CallBridge: chat and calls in one SDK, React hooks, $0.004/participant-min."),
        say(SARA, '2026-01-23T20:30:00Z', 'Going with CallBridge. Contract signed by legal 1/22.'),
      ],
      worklogs: [log(TOMAS, '2026-01-14T14:00:00Z', 10), log(TOMAS, '2026-01-20T14:00:00Z', 8), log(SARA, '2026-01-22T15:00:00Z', 4)],
    },
    {
      ref: 'chat-sdk', type: 'Story',
      summary: 'Driver chat and calls using CallBridge React SDK',
      description: 'Dispatcher and driver open a conversation from the route page. Use CallBridge <Conversation> component + hooks.',
      reporter: TOMAS,
      labels: ['driver-app'], fixVersions: ['1.10'],
      created: '2026-01-26T14:00:00Z', resolved: '2026-02-13T21:00:00Z',
      comments: [
        say(TOMAS, '2026-01-29T22:00:00Z', 'followed their React quickstart, call working between two browsers in an afternoon. rest is wiring to routes + our styling'),
        say(TOMAS, '2026-02-12T20:00:00Z', 'PR #4410 merged'),
      ],
      worklogs: [log(TOMAS, '2026-01-26T15:00:00Z', 16), log(TOMAS, '2026-02-02T14:00:00Z', 18), log(TOMAS, '2026-02-09T14:00:00Z', 12)],
    },
    {
      ref: 'chat-tokens', type: 'Task',
      summary: 'Token endpoint for CallBridge sessions',
      description: 'Server mints short-lived session tokens. See CallBridge docs > Server-side tokens.',
      reporter: DIEGO,
      labels: ['driver-app'], fixVersions: ['1.10'],
      created: '2026-01-27T15:00:00Z', resolved: '2026-01-30T21:00:00Z',
      comments: [say(DIEGO, '2026-01-30T20:30:00Z', 'per their docs, 15 min TTL, role=host for dispatcher. done')],
      worklogs: [log(DIEGO, '2026-01-28T14:00:00Z', 6), log(DIEGO, '2026-01-29T14:00:00Z', 4)],
    },
    {
      ref: 'chat-network', type: 'Task',
      summary: 'Bad network behavior (drivers on LTE / rural routes)',
      description: 'Dispatchers say a lot of routes run through rural areas. Check what happens on bad connections.',
      reporter: SARA,
      labels: ['R&D'], fixVersions: ['1.10'],
      created: '2026-02-16T14:00:00Z', resolved: '2026-02-19T21:00:00Z',
      comments: [
        say(TOMAS, '2026-02-18T19:00:00Z', "Throttled to the 'Weak 3G' profile in Chrome devtools. Calls freeze for ~5s then recover. CallBridge support pointed us to the adaptiveBitrate + simulcast options in their config docs."),
        say(TOMAS, '2026-02-19T20:00:00Z', 'Turned both on, re-ran the same profiles. Drops to audio-only + low-res video as their docs describe, no freezes over 1s. Good enough per Sara.'),
      ],
      worklogs: [log(TOMAS, '2026-02-17T14:00:00Z', 8), log(TOMAS, '2026-02-19T14:00:00Z', 6)],
    },
    {
      ref: 'chat-pilot', type: 'Task',
      summary: 'QA pass + pilot with 3 fleets',
      description: 'Run the test plan and a 2-week pilot with 3 customer fleets before 1.10.',
      reporter: LEAH,
      labels: ['driver-app'], fixVersions: ['1.10'],
      created: '2026-03-16T13:00:00Z', resolved: '2026-04-15T20:00:00Z',
      comments: [say(LEAH, '2026-04-14T19:00:00Z', 'Test plan 100% pass on Chrome/Safari/Edge + iOS/Android. Pilot: 212 conversations, 3 support tickets (all driver audio settings).')],
      worklogs: [log(LEAH, '2026-03-17T13:00:00Z', 8), log(LEAH, '2026-03-31T13:00:00Z', 8), log(LEAH, '2026-04-14T13:00:00Z', 8)],
    },
  ],
};

// ---- eta: the pattern of frozen case 07. The known method falls short, the vendor confirms it,
// and the team measures its own alternatives against its test set until it meets the target.
const eta: SampleEpic = {
  ref: 'eta',
  summary: 'ETA prediction under sparse GPS',
  description: "About a third of our stops are on rural routes where driver phones send a GPS ping only every 3-6 minutes (battery saver, weak coverage). Our ETA takes the routing API drive time from the last matched position, and customers say the 'arriving soon' message is off by 20+ minutes on those routes. The routing vendor confirmed their map matching does not support pings more than 2 minutes apart. Target for 2.1: mean ETA error under 4 min and p90 under 10 min for stops in the next hour, under 200 ms per update, 10k stops/day per fleet.",
  reporter: SARA,
  labels: ['R&D', 'eta'],
  fixVersions: ['2.1'],
  created: '2026-02-16T14:00:00Z',
  resolved: '2026-08-21T20:00:00Z',
  issues: [
    {
      ref: 'eta-testset', type: 'Task',
      summary: 'Sparse GPS test set + scoring script',
      description: 'Replay 6 weeks of finished routes from 4 pilot fleets with real arrival times, keeping only the pings rural drivers actually send. Script for ETA error per stop and update latency.',
      reporter: LENA,
      labels: ['eta'], fixVersions: [],
      created: '2026-02-17T14:00:00Z', resolved: '2026-03-02T21:00:00Z',
      comments: [say(LENA, '2026-03-02T20:00:00Z', 'test set done: 41,200 stops, one ping every 4.1 min on average, gaps up to 14 min. Current ETA on it: mean error 11.4 min, p90 27 min.')],
      worklogs: [log(LENA, '2026-02-17T15:00:00Z', 10), log(LENA, '2026-02-23T14:00:00Z', 10), log(DIEGO, '2026-02-24T14:00:00Z', 10)],
    },
    {
      ref: 'eta-mapmatch', type: 'Task',
      summary: 'Standard map matching + routing API ETA',
      description: 'Cheapest option first: snap the pings to roads with the usual HMM map matcher, then ask the routing API for drive time.',
      reporter: LENA,
      labels: ['eta'], fixVersions: [],
      created: '2026-03-03T14:00:00Z', resolved: '2026-03-06T21:00:00Z',
      comments: [
        say(LENA, '2026-03-04T20:00:00Z', 'HMM matcher on the sparse pings, then routing API drive time from the matched point. Mean error 9.8 min, p90 24 min. Most of the error is the matcher picking the wrong road between pings.'),
        say(DIEGO, '2026-03-06T19:00:00Z', "routing vendor support ticket #88213 answer: 'Map matching assumes a sampling interval of 30 seconds or less; intervals above 2 minutes are not supported.'"),
      ],
      worklogs: [log(LENA, '2026-03-03T15:00:00Z', 8), log(DIEGO, '2026-03-05T15:00:00Z', 4)],
    },
    {
      ref: 'eta-route-prior', type: 'Task',
      summary: 'Match pings against the planned route',
      description: 'We know where the driver is supposed to go. Use the plan as a prior instead of the whole road network.',
      reporter: LENA,
      labels: ['eta'], fixVersions: [],
      created: '2026-03-09T13:00:00Z', resolved: '2026-04-30T20:00:00Z',
      comments: [
        say(LENA, '2026-04-14T19:00:00Z', 'Matcher that only considers the planned path plus one-segment detours: wrong-road picks drop from 31% to 6% of gaps, mean error 7.1 min. Still bad when drivers skip or reorder stops.'),
        say(LENA, '2026-04-29T19:00:00Z', 'Added a stop-order check: if two pings in a row are closer to a later stop, re-sequence the rest of the plan before matching. Mean error 5.6 min, p90 13 min, but 380 ms per update on the server, over the 200 ms budget.'),
      ],
      worklogs: [
        log(LENA, '2026-03-09T14:00:00Z', 14), log(LENA, '2026-03-23T13:00:00Z', 14), log(LENA, '2026-04-06T13:00:00Z', 12),
        log(LENA, '2026-04-20T13:00:00Z', 12), log(DIEGO, '2026-04-21T13:00:00Z', 8), log(SARA, '2026-04-29T15:00:00Z', 4),
      ],
    },
    {
      ref: 'eta-speeds', type: 'Task',
      summary: 'Segment speeds from our own fleet history',
      description: 'Routing API speeds are for cars. Our vans stop, park and unload.',
      reporter: DIEGO,
      labels: ['eta'], fixVersions: [],
      created: '2026-05-04T13:00:00Z', resolved: '2026-05-27T20:00:00Z',
      comments: [
        say(DIEGO, '2026-05-12T19:00:00Z', 'Gradient-boosted model per road segment, trained on 9 months of our own traces (hour of day, vehicle type, stop density). With the old HMM matcher: mean error 8.9 min. Not enough on its own.'),
        say(DIEGO, '2026-05-26T19:00:00Z', 'With the planned-route matcher: mean 4.1 min, p90 9.6 min. Precomputed segment speeds by hour so the update path is a lookup: 120 ms per update.'),
      ],
      worklogs: [log(DIEGO, '2026-05-04T14:00:00Z', 16), log(DIEGO, '2026-05-11T13:00:00Z', 14), log(DIEGO, '2026-05-18T13:00:00Z', 14), log(LENA, '2026-05-25T13:00:00Z', 8)],
    },
    {
      ref: 'eta-chain', type: 'Task',
      summary: 'Full chain: re-sequence + planned-route matcher + segment speeds',
      description: 'Put the route matcher and the segment speeds together and score on the test set.',
      reporter: LENA,
      labels: ['eta'], fixVersions: ['2.1'],
      created: '2026-06-01T13:00:00Z', resolved: '2026-06-25T20:00:00Z',
      comments: [
        say(LENA, '2026-06-10T19:00:00Z', 'full chain on the test set: mean error 3.7 min, p90 8.4 min, 140 ms per update, 10k stops/day per fleet on one worker.'),
        say(LENA, '2026-06-24T19:00:00Z', 'Order matters: re-sequencing before matching is 0.9 min better than matching first. keeping re-sequence -> match -> segment speeds.'),
        say(SARA, '2026-06-25T18:00:00Z', "great, that's the 2.1 bar. write it up in the design doc please"),
      ],
      worklogs: [log(LENA, '2026-06-01T14:00:00Z', 12), log(DIEGO, '2026-06-08T13:00:00Z', 10), log(LENA, '2026-06-15T13:00:00Z', 12), log(SARA, '2026-06-25T13:00:00Z', 6)],
    },
    {
      ref: 'eta-notify', type: 'Story',
      summary: "New ETA in the 'arriving soon' message",
      description: 'Customer notification uses the new ETA.',
      reporter: TOMAS,
      labels: [], fixVersions: ['2.1'],
      created: '2026-07-06T13:00:00Z', resolved: '2026-07-17T20:00:00Z',
      comments: [say(TOMAS, '2026-07-17T19:00:00Z', 'done, uses the existing notification template')],
      worklogs: [log(TOMAS, '2026-07-07T13:00:00Z', 8), log(TOMAS, '2026-07-14T13:00:00Z', 6)],
    },
  ],
};

export const PARCELWISE: SampleDataset = {
  fiscalYear: 2026,
  company: 'Parcelwise Inc. (Atlanta, Georgia) sells Dispatch, route-planning software for regional delivery fleets. Engineering is in Atlanta.',
  releases: [
    { version: '1.9', released: '2025-11-17', notes: 'driver app proof-of-delivery photos' },
    { version: '1.10', released: '2026-04-20', notes: 'driver chat and calls with dispatch' },
    { version: '2.0', released: '2026-09-14', notes: 'large fleet support: plans up to 10,000 stops/day with time windows' },
    { version: '2.1', released: '2026-10-19', notes: 'ETAs for rural routes with sparse GPS' },
  ],
  epics: [planner, chat, eta],
  rates: [
    rate(BEN, 95, 'research'),
    rate(LENA, 100, 'research'),
    rate(DIEGO, 88, 'research'),
    rate(TOMAS, 82, 'research'),
    rate(SARA, 120, 'supervision'),
    rate(LEAH, 64, 'support'),
  ],
  answerIssueRef: 'planner-rewrite',
  sampleAnswer: "Tried 3. (1) Caching the distance matrix: no gain, the matrix was never the bottleneck. (2) Parallel 2-opt moves: 14 min to 9 min at 5k stops, still timed out at 10k. (3) Or-opt with neighbor lists: 6 min, but it broke time windows on 4% of stops. At that point we didn't know if any local search could hit 2 min with windows respected. PR #2231 splits the day into time-window clusters, solves them in parallel and repairs the borders: 50 s at 5k, 1m48s at 10k, no window violations.",
  vagueAnswer: 'we tried several approaches and picked the best one',
};

// ---- from the sample data to the EpicSnapshot the core reads

/** Keys as Jira would assign them when loading into an empty PW project: each epic and then its tickets, in order. */
const SAMPLE_PROJECT = 'PW';
const KEYS: ReadonlyMap<string, string> = (() => {
  const keys = new Map<string, string>();
  let n = 0;
  for (const e of PARCELWISE.epics) {
    keys.set(e.ref, `${SAMPLE_PROJECT}-${++n}`);
    for (const i of e.issues) keys.set(i.ref, `${SAMPLE_PROJECT}-${++n}`);
  }
  return keys;
})();

/** The key a sample ticket has in the test cases (project PW) */
export function sampleKey(ref: string): string {
  const key = KEYS.get(ref);
  if (!key) throw new Error(`Unknown sample ticket: ${ref}`);
  return key;
}

/** The declared assignee of a sample ticket: whoever logged the most hours on it (on a tie, the first one). */
export function sampleAssignee(issue: SampleIssue): Person | null {
  const hours = new Map<string, { person: Person; hours: number }>();
  for (const w of issue.worklogs) {
    const cur = hours.get(w.author.key) ?? { person: w.author, hours: 0 };
    cur.hours += w.hours;
    hours.set(w.author.key, cur);
  }
  let best: { person: Person; hours: number } | null = null;
  for (const h of hours.values()) if (!best || h.hours > best.hours) best = h;
  return best ? { ...best.person } : null;
}

/** A comment added to the sample data. byApp: a question this app already posted on the ticket */
type Extra = { issueRef: string; author: Person; created: string; body: string; byApp?: boolean };

function comment(id: string, author: Person, created: string, body: string, byApp = false): CommentSnap {
  return { id, author: { ...author }, created, updated: null, updateAuthor: null, body, byApp };
}

function toIssue(i: SampleIssue, extras: Extra[]): IssueSnap {
  const comments = [...i.comments, ...extras].map((c, n) => comment(`${i.ref}#${n + 1}`, c.author, c.created, c.body, 'byApp' in c && c.byApp === true));
  const worklogs: WorklogSnap[] = i.worklogs.map((w, n) =>
    ({ id: `${i.ref}#w${n + 1}`, author: { ...w.author }, started: w.started, seconds: Math.round(w.hours * 3600), updated: w.started }));
  return {
    id: i.ref, key: KEYS.get(i.ref)!, type: i.type, summary: i.summary, description: i.description,
    labels: [...i.labels], components: [], status: 'Done', done: true,
    created: i.created, resolved: i.resolved, fixVersions: [...i.fixVersions],
    assignee: sampleAssignee(i), comments, worklogs, descriptionSource: { author: { ...i.reporter }, date: i.created },
  };
}

/**
 * The sample epic as the core would read it, with the declared authors, dates and hours.
 * extra: comments added at the end of the given ticket (for example, the judge's answer), with their author and date as is.
 * Throws if an extra names a ticket that is not in that epic.
 */
export function sampleToSnapshot(ref: SampleEpic['ref'], extra: Extra[] = []): EpicSnapshot {
  const e = PARCELWISE.epics.find((x) => x.ref === ref);
  if (!e) throw new Error(`Unknown sample epic: ${ref}`);
  const known = new Set([e.ref, ...e.issues.map((i) => i.ref)]);
  for (const x of extra) if (!known.has(x.issueRef)) throw new Error(`Sample ticket ${x.issueRef} is not in epic ${ref}`);
  const epicExtras = extra.filter((x) => x.issueRef === e.ref);
  return {
    projectKey: SAMPLE_PROJECT,
    isSample: true,
    company: PARCELWISE.company,
    hoursRead: true,
    releases: PARCELWISE.releases.map((r) => ({ ...r })),
    epic: {
      id: e.ref, key: KEYS.get(e.ref)!, type: 'Epic', summary: e.summary, description: e.description,
      labels: [...e.labels], components: [], status: 'Done', done: true,
      created: e.created, resolved: e.resolved, fixVersions: [...e.fixVersions],
      assignee: null, comments: epicExtras.map((c, n) => comment(`${e.ref}#${n + 1}`, c.author, c.created, c.body, c.byApp === true)), worklogs: [],
      descriptionSource: { author: { ...e.reporter }, date: e.created },
    },
    issues: e.issues.map((i) => toIssue(i, extra.filter((x) => x.issueRef === i.ref))),
  };
}
