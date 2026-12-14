import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARCELWISE, SAMPLE_NOTICE, sampleAssignee, sampleToSnapshot } from '../../../src/core/sample/parcelwise';
import { SAMPLE_EXPECTATIONS, SAMPLE_REVIEWER, sampleRegressionCases } from '../../../src/core/sample/expectations';
import { buildSectionG } from '../../../src/core/sectiong/table';
import type { Component, Evaluation, HoursRow, IssueRole, SampleEpic, SampleIssue, Verdict } from '../../../src/core/types';

const VAGUE = "tried a few things, the obvious ones didn't help much";
const QUICKSTART = 'followed their React quickstart, call working between two browsers in an afternoon';
const ISO_2026 = /^2026-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
/** A date that exists in the calendar: passing it through Date gives it back unchanged (2026-02-30 does not). */
const isRealUtc = (d: string) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().replace('.000Z', 'Z') === d;
const isRealDay = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
const endOf = (w: { started: string; hours: number }) => new Date(Date.parse(w.started) + w.hours * 3_600_000).toISOString().replace('.000Z', 'Z');

const epic = (ref: SampleEpic['ref']) => PARCELWISE.epics.find((e) => e.ref === ref)!;
const allIssues = (): SampleIssue[] => PARCELWISE.epics.flatMap((e) => e.issues);
const hoursOf = (i: SampleIssue) => i.worklogs.reduce((a, w) => a + w.hours, 0);

function allStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => allStrings(x, out));
  return out;
}

interface CaseIssue {
  key: string; issue_type: string; summary: string; description: string; labels: string[];
  created: string; resolved: string; fix_versions: string[]; worklog_hours: number;
  comments: { author: string; created: string; body: string }[];
}
const caso08 = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'regression', 'cases', 'caso-08.json'), 'utf8')) as {
  product_releases: { version: string; released: string; notes: string }[];
  epic: Omit<CaseIssue, 'worklog_hours' | 'comments'>; issues: CaseIssue[];
};

describe('PARCELWISE: structure', () => {
  it('has the 3 epics planner, chat and eta, each with 5 to 7 tickets', () => {
    expect(PARCELWISE.epics.map((e) => e.ref)).toEqual(['planner', 'chat', 'eta']);
    for (const e of PARCELWISE.epics) {
      expect(e.issues.length).toBeGreaterThanOrEqual(5);
      expect(e.issues.length).toBeLessThanOrEqual(7);
    }
  });

  it('ticket refs are unique and do not clash with the epic refs', () => {
    const refs = [...PARCELWISE.epics.map((e) => e.ref), ...allIssues().map((i) => i.ref)];
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('every person with hours has a rate, and there is at least one supervision rate and one support rate', () => {
    const rated = new Set(PARCELWISE.rates.map((r) => r.person));
    for (const i of allIssues()) for (const w of i.worklogs) expect(rated, `${i.ref}: ${w.author.name}`).toContain(w.author.key);
    expect(PARCELWISE.rates.some((r) => r.rateClass === 'supervision')).toBe(true);
    expect(PARCELWISE.rates.some((r) => r.rateClass === 'support')).toBe(true);
    expect(new Set(PARCELWISE.rates.map((r) => r.person)).size).toBe(PARCELWISE.rates.length);
    expect(PARCELWISE.rates.every((r) => Number.isInteger(r.hourlyCostCents) && r.hourlyCostCents > 0)).toBe(true);
  });

  it('every sample person has a sample: key, and their rate has the same name as their hours', () => {
    const people = [
      ...allIssues().flatMap((i) => [...i.comments.map((c) => c.author), ...i.worklogs.map((w) => w.author)]),
      ...PARCELWISE.rates.map((r) => ({ key: r.person, name: r.name })),
    ];
    for (const p of people) expect(p.key).toMatch(/^sample:[a-z-]+$/);
    const nameByKey = new Map(PARCELWISE.rates.map((r) => [r.person, r.name]));
    for (const p of people) expect(nameByKey.get(p.key)).toBe(p.name);
  });

  it('no text names a ticket key', () => {
    const hits = allStrings(PARCELWISE).filter((s) => /\b[A-Z]{2,}-\d+\b/.test(s));
    expect(hits).toEqual([]);
  });

  it('epics, tickets, comments and hours have a 2026 UTC date and time', () => {
    const dates = [
      ...PARCELWISE.epics.flatMap((e) => [e.created, e.resolved]),
      ...allIssues().flatMap((i) => [i.created, i.resolved, ...i.comments.map((c) => c.created), ...i.worklogs.map((w) => w.started)]),
    ];
    for (const d of dates) {
      expect(d).toMatch(ISO_2026);
      expect(isRealUtc(d), `${d} does not exist`).toBe(true);
    }
    for (const r of PARCELWISE.releases) expect(isRealDay(r.released), `${r.version} ${r.released}`).toBe(true);
    expect(PARCELWISE.fiscalYear).toBe(2026);
  });

  it('the date check rejects a day that does not exist', () => {
    expect(isRealUtc('2026-02-30T20:00:00Z')).toBe(false);
    expect(isRealUtc('2026-02-28T20:00:00Z')).toBe(true);
    expect(isRealDay('2026-02-30')).toBe(false);
  });

  it('each worklog starts and ends inside its ticket, and each comment comes after the ticket was created', () => {
    for (const i of allIssues()) {
      for (const w of i.worklogs) {
        expect(w.hours).toBeGreaterThan(0);
        expect(w.started >= i.created, `${i.ref} starts ${w.started}`).toBe(true);
        expect(endOf(w) <= i.resolved, `${i.ref} ${w.author.name} ends ${endOf(w)}, after the close ${i.resolved}`).toBe(true);
      }
      for (const c of i.comments) expect(c.created >= i.created, `${i.ref} ${c.created}`).toBe(true);
      expect(i.resolved > i.created).toBe(true);
    }
  });

  it('each ticket falls inside its epic', () => {
    for (const e of PARCELWISE.epics) {
      for (const i of e.issues) expect(i.created >= e.created && i.resolved <= e.resolved, i.ref).toBe(true);
    }
  });

  it('the versions exist, the 2025 one from case 08 stays, and each epic closes before its release', () => {
    expect(PARCELWISE.releases).toContainEqual(caso08.product_releases[0]);
    expect(PARCELWISE.releases[0]!.released.startsWith('2025-')).toBe(true);
    const released = new Map(PARCELWISE.releases.map((r) => [r.version, r.released]));
    for (const e of PARCELWISE.epics) {
      expect(e.fixVersions).toHaveLength(1);
      const day = released.get(e.fixVersions[0]!);
      expect(day, e.ref).toBeDefined();
      expect(e.resolved.slice(0, 10) < day!, e.ref).toBe(true);
      for (const i of e.issues) for (const v of i.fixVersions) expect(released.has(v), `${i.ref} ${v}`).toBe(true);
    }
  });
});

describe('PARCELWISE: content of each epic', () => {
  it('planner keeps the tickets, comments, versions, dates and hours of case 08', () => {
    const p = epic('planner');
    expect(p.summary).toBe(caso08.epic.summary);
    expect(p.description).toBe(caso08.epic.description);
    expect(p.labels).toEqual(caso08.epic.labels);
    expect(p.fixVersions).toEqual(caso08.epic.fix_versions);
    expect(p.created.slice(0, 10)).toBe(caso08.epic.created);
    expect(p.resolved.slice(0, 10)).toBe(caso08.epic.resolved);
    expect(p.issues).toHaveLength(caso08.issues.length);
    p.issues.forEach((i, n) => {
      const c = caso08.issues[n]!;
      expect(i.type).toBe(c.issue_type);
      expect(i.summary).toBe(c.summary);
      expect(i.description).toBe(c.description);
      expect(i.labels).toEqual(c.labels);
      expect(i.fixVersions).toEqual(c.fix_versions);
      expect(i.created.slice(0, 10)).toBe(c.created);
      expect(i.resolved.slice(0, 10)).toBe(c.resolved);
      expect(hoursOf(i)).toBe(c.worklog_hours);
      expect(i.comments.map((m) => ({ author: m.author.name, created: m.created.slice(0, 10), body: m.body })))
        .toEqual(c.comments.map((m) => ({ author: m.author.replace(/\s*\(.*\)$/, ''), created: m.created, body: m.body })));
    });
  });

  it('chat has the R&D label and the quickstart sentence', () => {
    const c = epic('chat');
    expect(c.summary).toBe('Driver chat');
    expect(c.labels).toContain('R&D');
    expect(c.issues.flatMap((i) => i.comments.map((m) => m.body)).some((b) => b.includes(QUICKSTART))).toBe(true);
  });

  it('eta is named as in the mockup', () => {
    expect(epic('eta').summary).toBe('ETA prediction under sparse GPS');
  });

  it('the two answers: the sample one starts like the mockup and fits in 600 characters; the vague one is as specified', () => {
    expect(PARCELWISE.sampleAnswer.startsWith('Tried 3. (1) Caching the distance matrix: no gain')).toBe(true);
    expect(PARCELWISE.sampleAnswer.length).toBeLessThanOrEqual(600);
    expect(PARCELWISE.vagueAnswer).toBe('we tried several approaches and picked the best one');
  });

  it('answerIssueRef is the planner ticket with the vague sentence', () => {
    const i = epic('planner').issues.find((x) => x.ref === PARCELWISE.answerIssueRef)!;
    expect(i.summary).toBe('Rewrite planner core');
    expect(i.comments.some((c) => c.body === VAGUE)).toBe(true);
  });

});

describe('PARCELWISE: the Section G table the judge will see', () => {
  // Roles expected from the AI. Whatever is not here stays excluded (the progress bar, the customer message, all of chat).
  const ROLES: Record<string, IssueRole> = {
    'planner-profile': 'research', 'planner-rewrite': 'research', 'planner-validate': 'support', 'planner-capacity': 'support',
    'eta-testset': 'support', 'eta-mapmatch': 'research', 'eta-route-prior': 'research', 'eta-speeds': 'research', 'eta-chain': 'research',
  };
  const snaps = { planner: sampleToSnapshot('planner'), chat: sampleToSnapshot('chat'), eta: sampleToSnapshot('eta') };
  const notShown = { status: 'missing' as const, quote: null };

  function component(ref: SampleEpic['ref'], verdict: Verdict): Component {
    const s = snaps[ref];
    const latest: Evaluation = {
      verdict, reason: `${ref} reason`, evidence: [],
      tests: { permitted_purpose: notShown, technological: notShown, uncertainty: notShown, experimentation: notShown },
      issues: s.issues.map((i) => ({ key: i.key, role: ROLES[i.id] ?? 'excluded', exclusionReason: ROLES[i.id] ? null : 'Routine' })),
      questions: [], infoSought: [], dropped: [],
    };
    return {
      epic: s.epic.key, projectKey: s.projectKey, name: s.epic.summary, isSample: true, type49d: 'All Others', software49e: null,
      verdict, latest, inputHash: null, truncated: false, claim: 'unconfirmed', withdrawnReason: null, confirmedBy: null, confirmedAt: null,
      confirmedInputHash: null, infoSoughtApproved: null, state: 'idle', lastError: null,
    };
  }
  const hours: HoursRow[] = Object.values(snaps).flatMap((s) => s.issues.flatMap((i) => i.worklogs.map((w) =>
    ({ epic: s.epic.key, issue: i.key, worklogId: w.id, person: w.author, started: w.started, seconds: w.seconds }))));
  const table = (planner: Verdict) => buildSectionG({
    fiscalYear: 2026, mode: 'sample', hours, rates: PARCELWISE.rates, records: {},
    components: [component('planner', planner), component('chat', 'routine'), component('eta', 'proof_on_file')],
  });

  it('eta and planner are the rows, chat goes to not claimed, and the amounts come from the sample rates', () => {
    const t = table('needs_answer');
    // eta: col. 50 = Lena and Diego on the 4 research tickets (US$15,008); 51 = Sara 10 h (US$1,200); 52 = the test set (US$2,880).
    // planner: 50 = Ben on the profile and the rewrite (US$13,680); 51 = Sara 16 h (US$1,920); 52 = validation and the bug (US$2,065).
    expect(t.rows.map((r) => ({ epic: r.epic, state: r.state, hours: r.hours, research: r.researchCents, supervision: r.supervisionCents,
      support: r.supportCents, total: r.totalCents, cumulative: r.cumulativePct }))).toEqual([
      { epic: snaps.eta.epic.key, state: 'proof', hours: 198, research: 1_500_800, supervision: 120_000, support: 288_000, total: 1_908_800, cumulative: 51.9 },
      { epic: snaps.planner.epic.key, state: 'needs_answer', hours: 185, research: 1_368_000, supervision: 192_000, support: 206_500, total: 1_766_500, cumulative: 100 },
    ]);
    expect(t.notClaimed).toEqual([{ epic: snaps.chat.epic.key, name: 'Driver chat', hours: 116, reason: 'chat reason' }]);
    expect(t.aggregate).toBeNull();
    expect(t.total.totalCents).toBe(3_675_300);
    expect(t.reportedPct).toBe(100);
    expect(t.backedCents).toBe(1_908_800);
    expect(t.waitingCents).toBe(1_766_500);
    expect(t.missingRates).toEqual([]);
  });

  it('with the answer, planner becomes backed and nothing is left waiting', () => {
    const t = table('proof_on_file');
    expect(t.rows.map((r) => [r.epic, r.state])).toEqual([[snaps.eta.epic.key, 'proof'], [snaps.planner.epic.key, 'proof']]);
    expect(t.backedCents).toBe(3_675_300);
    expect(t.waitingCents).toBe(0);
  });
});

// 2026-12-09: the description of each sample ticket has a simulated author and date, like its comments,
// so the demo ledger never shows "Unknown author" on a quote from a description
describe('PARCELWISE: who wrote each description', () => {
  it('each epic and each ticket declares who wrote its description, a sample person', () => {
    const people = new Set(PARCELWISE.rates.map((r) => r.person));
    for (const x of [...PARCELWISE.epics, ...allIssues()]) expect(people, x.ref).toContain(x.reporter.key);
  });

  it('sampleToSnapshot puts that author and the declared creation date in the description source', () => {
    for (const e of PARCELWISE.epics) {
      const s = sampleToSnapshot(e.ref);
      const declared = new Map([e, ...e.issues].map((x) => [x.ref, x.reporter]));
      for (const i of [s.epic, ...s.issues]) {
        expect(i.descriptionSource, i.id).toEqual({ author: declared.get(i.id), date: i.created });
      }
    }
  });
});

describe('SAMPLE_NOTICE', () => {
  it('is the specified notice', () => {
    expect(SAMPLE_NOTICE).toBe('Sample data: authors and dates simulated');
  });
});

describe('sampleAssignee', () => {
  it('is whoever logged the most hours on the ticket; with no hours, no one', () => {
    const rewrite = epic('planner').issues.find((i) => i.ref === 'planner-rewrite')!;
    expect(sampleAssignee(rewrite)?.name).toBe('Ben Okoro');
    expect(sampleAssignee({ ...rewrite, worklogs: [] })).toBeNull();
  });
});

describe('sampleToSnapshot', () => {
  it('planner has the vague sentence in its ticket', () => {
    const s = sampleToSnapshot('planner');
    const bodies = s.issues.flatMap((i) => i.comments.map((c) => c.body));
    expect(bodies).toContain(VAGUE);
  });

  it('marks the sample, copies the company and the versions, and declares that the hours were read', () => {
    const s = sampleToSnapshot('eta');
    expect(s.isSample).toBe(true);
    expect(s.hoursRead).toBe(true);
    expect(s.company).toBe(PARCELWISE.company);
    expect(s.releases).toEqual(PARCELWISE.releases);
    expect(s.releases).not.toBe(PARCELWISE.releases);
    expect(s.epic.type).toBe('Epic');
    expect(s.epic.summary).toBe(epic('eta').summary);
    expect(s.issues).toHaveLength(epic('eta').issues.length);
  });

  it('the 3 epics give 19 distinct keys of the same project, in load order', () => {
    const snaps = (['planner', 'chat', 'eta'] as const).map((r) => sampleToSnapshot(r));
    const keys = snaps.flatMap((s) => [s.epic.key, ...s.issues.map((i) => i.key)]);
    expect(new Set(keys).size).toBe(19);
    for (const s of snaps) {
      expect(s.projectKey).toBe('PW');
      for (const k of [s.epic.key, ...s.issues.map((i) => i.key)]) expect(k.startsWith('PW-')).toBe(true);
    }
    expect(keys.map((k) => Number(k.split('-')[1]))).toEqual(Array.from({ length: 19 }, (_, n) => n + 1));
  });

  it('applies the declared authors, dates and hours, with stable ids', () => {
    const s = sampleToSnapshot('planner');
    const src = epic('planner').issues.find((i) => i.ref === 'planner-rewrite')!;
    const i = s.issues.find((x) => x.id === 'planner-rewrite')!;
    expect(i.summary).toBe(src.summary);
    expect(i.created).toBe(src.created);
    expect(i.resolved).toBe(src.resolved);
    expect(i.done).toBe(true);
    expect(i.assignee?.name).toBe('Ben Okoro');
    expect(i.comments.map((c) => ({ id: c.id, author: c.author, created: c.created, body: c.body })))
      .toEqual(src.comments.map((c, n) => ({ id: `planner-rewrite#${n + 1}`, author: c.author, created: c.created, body: c.body })));
    expect(i.comments.every((c) => c.byApp === false && c.updated === null && c.updateAuthor === null)).toBe(true);
    expect(i.worklogs.map((w) => ({ id: w.id, author: w.author, started: w.started, seconds: w.seconds })))
      .toEqual(src.worklogs.map((w, n) => ({ id: `planner-rewrite#w${n + 1}`, author: w.author, started: w.started, seconds: w.hours * 3600 })));
  });

  it('with extra, adds the comment to the requested ticket with its author and date as given', () => {
    const author = { key: 'acct-123', name: 'Someone Else' };
    const s = sampleToSnapshot('planner', [{ issueRef: 'planner-rewrite', author, created: '2027-01-15T15:00:00Z', body: 'Tried 3.' }]);
    const i = s.issues.find((x) => x.id === 'planner-rewrite')!;
    const last = i.comments[i.comments.length - 1]!;
    expect(last).toEqual({ id: 'planner-rewrite#4', author, created: '2027-01-15T15:00:00Z', updated: null, updateAuthor: null, body: 'Tried 3.', byApp: false });
    expect(i.comments).toHaveLength(4);
    // The other tickets and the original set do not change.
    expect(s.issues.filter((x) => x.id !== 'planner-rewrite').map((x) => x.comments.length))
      .toEqual(epic('planner').issues.filter((x) => x.ref !== 'planner-rewrite').map((x) => x.comments.length));
    expect(sampleToSnapshot('planner').issues.find((x) => x.id === 'planner-rewrite')!.comments).toHaveLength(3);
  });

  it('with extra on a ticket that is not in that epic, throws', () => {
    const author = { key: 'acct-123', name: 'Someone Else' };
    expect(() => sampleToSnapshot('chat', [{ issueRef: 'planner-rewrite', author, created: '2027-01-15T15:00:00Z', body: 'x' }])).toThrow();
  });
});

describe('SAMPLE_EXPECTATIONS', () => {
  it('are the five specified ones, plus the video sequence', () => {
    expect(SAMPLE_EXPECTATIONS).toEqual({
      planner: 'needs_answer', chat: 'routine', eta: 'proof_on_file',
      plannerAfterSampleAnswer: 'proof_on_file', plannerAfterVagueAnswer: 'needs_answer',
      plannerVideoSequence: 'proof_on_file',
    });
  });
});

describe('sampleRegressionCases', () => {
  it('builds the five expectations, with the answers written by another person on 2027-01-15', () => {
    const cases = sampleRegressionCases();
    expect(cases.map((c) => c.name)).toEqual(Object.keys(SAMPLE_EXPECTATIONS));
    for (const c of cases) expect(c.expected).toBe(SAMPLE_EXPECTATIONS[c.name]);
    expect(SAMPLE_REVIEWER.key.startsWith('sample:')).toBe(false);
    for (const [name, text] of [['plannerAfterSampleAnswer', PARCELWISE.sampleAnswer], ['plannerAfterVagueAnswer', PARCELWISE.vagueAnswer]] as const) {
      const s = cases.find((c) => c.name === name)!.snapshot;
      const last = s.issues.find((i) => i.id === PARCELWISE.answerIssueRef)!.comments.at(-1)!;
      expect(last.body).toBe(text);
      expect(last.author).toEqual(SAMPLE_REVIEWER);
      expect(last.created).toBe('2027-01-15T15:00:00Z');
    }
    const plain = cases.find((c) => c.name === 'planner')!.snapshot;
    expect(plain.issues.find((i) => i.id === PARCELWISE.answerIssueRef)!.comments).toHaveLength(3);
  });

  it('the video sequence: question, vague answer, another question and the real answer, with the linked pull request', () => {
    const video = sampleRegressionCases().find((c) => c.name === 'plannerVideoSequence')!;
    const added = video.snapshot.issues.find((i) => i.id === PARCELWISE.answerIssueRef)!.comments.slice(3);
    expect(added.map((c) => c.byApp)).toEqual([true, false, true, false]);
    expect(added[1]!.body).toBe(PARCELWISE.vagueAnswer);
    expect(added[3]!.body).toBe(PARCELWISE.sampleAnswer);
    expect(added.filter((c) => !c.byApp).every((c) => c.author.key === SAMPLE_REVIEWER.key)).toBe(true);
    expect(video.links).toHaveLength(1);
    expect(video.links[0]).toMatchObject({ kind: 'pull_request', state: 'OPEN' });
    for (const c of sampleRegressionCases().filter((x) => x.name !== 'plannerVideoSequence')) expect(c.links).toEqual([]);
  });

  it('the answer is written after the last sample release', () => {
    const last = PARCELWISE.releases.map((r) => r.released).sort().at(-1)!;
    expect('2027-01-15' > last).toBe(true);
  });
});
