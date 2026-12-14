// createSample against a fake Jira project with state, and the per-ticket write limit.
// What matters: load the 3 epics with their tickets, comments and hours; save the progress after each creation;
// and resume a load cut at any point without duplicating anything.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeRest } from './support/fakeRest';
import { PROJECT, SampleJira, TYPES } from './support/sampleJira';
import type { SampleProgress } from '../../src/ports';
import { PARCELWISE } from '../../src/core/sample/parcelwise';
import { verifyEvaluation } from '../../src/core/ai/verify';

const h = vi.hoisted(() => ({ rest: null as unknown as { handle: (actor: 'app' | 'user', path: string, init?: object) => Promise<unknown> } }));
vi.mock('@forge/api', async (orig) => {
  const a = await orig<typeof import('@forge/api')>();
  const mk = (actor: 'app' | 'user') => () => ({ requestJira: (r: { value: string }, init?: object) => h.rest.handle(actor, r.value, init) });
  return { ...a, default: { ...a.default, asApp: mk('app'), asUser: mk('user') }, asApp: mk('app'), asUser: mk('user') };
});

import { JiraHttpError, WriteLimiter, makeForgeJira } from '../../src/adapters/forge/jira';
import { textToAdf, toJiraDate } from '../../src/adapters/forge/adf';

const LOADER = { key: '5c0a1b2c3d4e5f6a7b8c9d0e', name: 'Demo Admin' };
const EMPTY: SampleProgress = { issues: {}, comments: {}, finished: false };
const EPICS = PARCELWISE.epics;
const ALL_REFS = EPICS.flatMap((e) => [e.ref, ...e.issues.map((i) => i.ref)]);
const COMMENT_KEYS = EPICS.flatMap((e) => e.issues.flatMap((i) => i.comments.map((_, k) => `${i.ref}#${k + 1}`)));
const WORKLOG_KEYS = EPICS.flatMap((e) => e.issues.flatMap((i) => i.worklogs.map((_, k) => `${i.ref}#w${k + 1}`)));

let rest: FakeRest;
let site: SampleJira;
let clock: number;
let saves: SampleProgress[];
const jira = () => makeForgeJira({ sleep: async (ms) => { clock += ms; }, nowMs: () => clock });
const save = async (p: SampleProgress): Promise<void> => { saves.push(structuredClone(p)); };
const lastSaved = (): SampleProgress => structuredClone(saves[saves.length - 1] ?? EMPTY);

beforeEach(() => {
  rest = new FakeRest();
  h.rest = rest;
  site = new SampleJira(rest);
  clock = 1_000_000;
  saves = [];
});

/** Each sample ref exists only once in Jira, and so does each declared comment and worklog */
function expectNoDuplicates(): void {
  expect(site.issues.map((i) => site.refOf(i)).sort()).toEqual([...ALL_REFS].sort());
  for (const e of EPICS) for (const i of e.issues) {
    const marks = site.commentsOf(i.ref).map((c) => JSON.stringify(c.properties));
    expect(new Set(marks).size).toBe(marks.length);
    expect(marks).toHaveLength(i.comments.length);
  }
}

describe('createSample on an empty project', () => {
  it('creates the 3 epics and their tickets, assigned to the loader, labeled and marked with their ref', async () => {
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    expect(p.finished).toBe(true);
    expect(Object.keys(p.issues).sort()).toEqual([...ALL_REFS].sort());
    expectNoDuplicates();
    for (const e of EPICS) {
      const epic = site.byRef(e.ref)[0]!;
      expect(p.issues[e.ref]).toEqual({ key: epic.key, id: epic.id });
      expect(epic.fields).toMatchObject({
        project: { id: PROJECT.id }, issuetype: { id: TYPES.epic.id }, summary: e.summary, description: textToAdf(e.description),
        labels: [...e.labels, 'ul-sample', `ul-ref-${e.ref}`], assignee: { id: LOADER.key },
      });
      for (const i of e.issues) {
        const issue = site.byRef(i.ref)[0]!;
        expect(issue.fields).toMatchObject({ summary: i.summary, description: textToAdf(i.description), parent: { key: epic.key }, labels: [...i.labels, 'ul-sample', `ul-ref-${i.ref}`] });
      }
    }
  });

  it('uses the declared work type, or Task when the project does not have it', async () => {
    await jira().createSample('PW', LOADER, EMPTY, save);
    const typeOf = (ref: string) => (site.byRef(ref)[0]!.fields.issuetype as { id: string }).id;
    expect(typeOf('planner-rewrite')).toBe(TYPES.story.id);
    expect(typeOf('planner-profile')).toBe(TYPES.task.id);
    expect(typeOf('planner-capacity')).toBe(TYPES.task.id);   // Bug: the project does not have it
  });

  it('creates at most 50 tickets per call: the epics first, then their tickets', async () => {
    await jira().createSample('PW', LOADER, EMPTY, save);
    const bulks = rest.to('POST', '/rest/api/3/issue/bulk').map((c) => (c.body as { issueUpdates: unknown[] }).issueUpdates.length);
    expect(bulks).toEqual([3, ALL_REFS.length - 3]);
    expect(rest.calls.every((c) => c.actor === 'app')).toBe(true);
  });

  it('saves on each epic the ids of its tickets, so a fresh search can be reconciled', async () => {
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    for (const e of EPICS) {
      expect(site.byRef(e.ref)[0]!.properties['ul.sample']).toEqual({ ref: e.ref, issueIds: e.issues.map((i) => Number(p.issues[i.ref]!.id)) });
    }
  });

  it('writes each comment with the Sample header first and its mark, after the tickets', async () => {
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    const [first] = site.commentsOf('planner-rewrite');
    expect(first!.body).toEqual({ type: 'doc', version: 1, content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Sample · Ben Okoro · 2026-05-15' }] },
      { type: 'paragraph', content: [{ type: 'text', text: "tried a few things, the obvious ones didn't help much" }] },
    ] });
    expect(first!.properties).toEqual([{ key: 'ul.sample', value: { ref: 'planner-rewrite', n: 1 } }]);
    expect(Object.keys(p.comments).filter((k) => !k.includes('#w')).sort()).toEqual([...COMMENT_KEYS].sort());
  });

  it('logs the declared hours without notifying anyone, marked with their ref', async () => {
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    const declared = EPICS[0]!.issues.find((i) => i.ref === 'planner-rewrite')!.worklogs;
    expect(site.worklogsOf('planner-rewrite').map((w) => [w.started, w.timeSpentSeconds])).toEqual(declared.map((w) => [toJiraDate(w.started), Math.round(w.hours * 3600)]));
    expect(site.worklogsOf('planner-rewrite')[0]!.properties).toEqual([{ key: 'ul.sample', value: { ref: 'planner-rewrite', n: 1 } }]);
    const posts = rest.to('POST', /\/worklog\?/);
    expect(posts.every((c) => c.path.endsWith('/worklog?notifyUsers=false&adjustEstimate=leave'))).toBe(true);
    expect(Object.keys(p.comments).filter((k) => k.includes('#w')).sort()).toEqual([...WORKLOG_KEYS].sort());
  });

  it('saves the progress after every creation', async () => {
    await jira().createSample('PW', LOADER, EMPTY, save);
    expect(Object.keys(saves[0]!.issues)).toHaveLength(3);
    expect(Object.keys(saves[1]!.issues)).toHaveLength(ALL_REFS.length);
    const counts = saves.map((s) => Object.keys(s.comments).length);
    for (let k = 1; k < counts.length; k++) expect(counts[k]! - counts[k - 1]!).toBeLessThanOrEqual(1);
    expect(counts[counts.length - 1]).toBe(COMMENT_KEYS.length + WORKLOG_KEYS.length);
    expect(saves[saves.length - 1]!.finished).toBe(true);
    expect(saves.slice(0, -1).every((s) => !s.finished)).toBe(true);
  });

  it('fills Epic Name when the project asks for it', async () => {
    site.epicNameRequired = true;
    await jira().createSample('PW', LOADER, EMPTY, save);
    for (const e of EPICS) expect(site.byRef(e.ref)[0]!.fields.customfield_10011).toBe(e.summary);
  });

  it('loads without an assignee when Jira will not assign the loader', async () => {
    site.rejectAssignee = true;
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
    expect(site.issues.every((i) => i.fields.assignee === undefined)).toBe(true);
  });

  it('refuses a project without the Epic type before creating anything', async () => {
    site.types = [TYPES.task, TYPES.subtask];
    await expect(jira().createSample('PW', LOADER, EMPTY, save)).rejects.toThrow(/Epic/);
    expect(rest.to('POST', '/rest/api/3/issue/bulk')).toEqual([]);
  });
});

describe('createSample resumes without duplicates', () => {
  it('does nothing when the progress is finished', async () => {
    const done = { issues: { planner: { key: 'PW-1', id: '1' } }, comments: {}, finished: true };
    expect(await jira().createSample('PW', LOADER, done, save)).toEqual(done);
    expect(rest.calls).toEqual([]);
  });

  it('after a cut between creating the epics and saving them, finds them by their label instead of creating them again', async () => {
    let first = true;
    const crashOnce = async (p: SampleProgress): Promise<void> => {
      if (first) { first = false; throw new Error('cut'); }
      await save(p);
    };
    await expect(jira().createSample('PW', LOADER, EMPTY, crashOnce)).rejects.toThrow('cut');
    expect(site.issues).toHaveLength(3);
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
    expect(rest.to('POST', '/rest/api/3/issue/bulk').map((c) => (c.body as { issueUpdates: unknown[] }).issueUpdates.length)).toEqual([3, ALL_REFS.length - 3]);
  });

  it('adopts a ticket by its ul-ref label even after it lost the ul-sample label, and searches by ul-ref only', async () => {
    let first = true;
    const crashOnce = async (p: SampleProgress): Promise<void> => {
      if (first) { first = false; throw new Error('cut'); }
      await save(p);
    };
    await expect(jira().createSample('PW', LOADER, EMPTY, crashOnce)).rejects.toThrow('cut');
    const planner = site.byRef('planner')[0]!;
    planner.fields.labels = (planner.fields.labels as string[]).filter((l) => l !== 'ul-sample');
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
    const jqls = rest.to('POST', '/rest/api/3/search/jql').map((c) => (c.body as { jql: string }).jql);
    expect(jqls.length).toBeGreaterThan(0);
    for (const jql of jqls) {
      expect(jql).toMatch(/^project = 10020 AND labels in \("ul-ref-[^"]+"(, "ul-ref-[^"]+")*\) ORDER BY key ASC$/);
      expect(jql).not.toContain('"ul-sample"');
    }
  });

  /** First run: Jira creates the 3 epics and the bulk of their tickets fails; the saved progress has only the epics */
  async function stopAfterEpics(): Promise<SampleProgress> {
    site.failBulkCall = 2;
    await expect(jira().createSample('PW', LOADER, EMPTY, save)).rejects.toThrow(/503/);
    const saved = lastSaved();
    expect(Object.keys(saved.issues).sort()).toEqual(['chat', 'eta', 'planner']);
    return saved;
  }

  it('reads the saved epics by id before using them as parent, and creates again one that was deleted', async () => {
    const saved = await stopAfterEpics();
    const chat = site.byRef('chat')[0]!;
    site.issues.splice(site.issues.indexOf(chat), 1);
    const p = await jira().createSample('PW', LOADER, saved, save);
    expect(p.finished).toBe(true);
    for (const e of EPICS) expect(rest.to('GET', `/rest/api/3/issue/${saved.issues[e.ref]!.id}?fields=`)).toHaveLength(1);
    expectNoDuplicates();
    const newChat = site.byRef('chat')[0]!;
    expect(newChat.id).not.toBe(chat.id);
    for (const i of EPICS[1]!.issues) expect(site.byRef(i.ref)[0]!.fields.parent).toEqual({ key: newChat.key });
  });

  it('uses the current key of a saved epic whose key changed', async () => {
    const saved = await stopAfterEpics();
    const planner = site.byRef('planner')[0]!;
    planner.key = 'PW-900';
    const p = await jira().createSample('PW', LOADER, saved, save);
    expect(p.issues.planner).toEqual({ key: 'PW-900', id: planner.id });
    for (const i of EPICS[0]!.issues) expect(site.byRef(i.ref)[0]!.fields.parent).toEqual({ key: 'PW-900' });
  });

  const crashAtFifthComment = () => {
    let calls = 0;
    return async (p: SampleProgress): Promise<void> => {
      if (Object.keys(p.comments).length === 5 && calls++ === 0) throw new Error('cut');
      await save(p);
    };
  };

  it('after a cut between creating a comment and saving it, adopts the comment instead of writing it again', async () => {
    await expect(jira().createSample('PW', LOADER, EMPTY, crashAtFifthComment())).rejects.toThrow('cut');
    expect(site.totalComments()).toBe(5);
    expect(Object.keys(lastSaved().comments)).toHaveLength(4);
    const p = await jira().createSample('PW', LOADER, lastSaved(), save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
    expect(site.totalComments()).toBe(COMMENT_KEYS.length);
  });

  it('adopts the comment through the comment list when the comments page leaves out the properties', async () => {
    await expect(jira().createSample('PW', LOADER, EMPTY, crashAtFifthComment())).rejects.toThrow('cut');
    site.hideCommentProperties = true;
    const p = await jira().createSample('PW', LOADER, lastSaved(), save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
  });

  it('stops instead of writing a comment again when its marks cannot be read', async () => {
    await expect(jira().createSample('PW', LOADER, EMPTY, crashAtFifthComment())).rejects.toThrow('cut');
    site.hideCommentProperties = true;
    site.commentListOmits = true;
    await expect(jira().createSample('PW', LOADER, lastSaved(), save)).rejects.toThrow(/properties/i);
    expect(site.totalComments()).toBe(5);
  });

  it('after Jira fails a comment, the next run picks up from the saved progress', async () => {
    site.failCommentAfter = 7;
    await expect(jira().createSample('PW', LOADER, EMPTY, save)).rejects.toBeInstanceOf(JiraHttpError);
    const p = await jira().createSample('PW', LOADER, lastSaved(), save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
  });

  it('after a cut between logging hours and saving them, adopts the logged hours', async () => {
    let calls = 0;
    const crashAtThirdWorklog = async (p: SampleProgress): Promise<void> => {
      if (Object.keys(p.comments).filter((k) => k.includes('#w')).length === 3 && calls++ === 0) throw new Error('cut');
      await save(p);
    };
    await expect(jira().createSample('PW', LOADER, EMPTY, crashAtThirdWorklog)).rejects.toThrow('cut');
    await jira().createSample('PW', LOADER, lastSaved(), save);
    const logged = [...site.worklogs.values()].flat().map((w) => JSON.stringify(w.properties));
    expect(new Set(logged).size).toBe(logged.length);
    expect(logged).toHaveLength(WORKLOG_KEYS.length);
  });

  it('creates only the tickets that failed in a partial bulk', async () => {
    site.failBulkSummary = 'Rewrite planner core';
    await expect(jira().createSample('PW', LOADER, EMPTY, save)).rejects.toThrow(/Rewrite planner core|planner-rewrite/);
    expect(Object.keys(lastSaved().issues)).toHaveLength(ALL_REFS.length - 1);
    const p = await jira().createSample('PW', LOADER, lastSaved(), save);
    expect(p.finished).toBe(true);
    expectNoDuplicates();
    expect(rest.to('POST', '/rest/api/3/issue/bulk').map((c) => (c.body as { issueUpdates: unknown[] }).issueUpdates.length)).toEqual([3, ALL_REFS.length - 3, 1]);
  });

  it('keeps going when Jira does not take the hours, and stops trying after the first refusal', async () => {
    site.timeTracking = false;
    const p = await jira().createSample('PW', LOADER, EMPTY, save);
    expect(p.finished).toBe(true);
    expect(Object.keys(p.comments).filter((k) => k.includes('#w'))).toEqual([]);
    expect(rest.to('GET', /\/worklog\?/).length + rest.to('POST', /\/worklog\?/).length).toBe(1);
  });
});

describe('the sample read back', () => {
  it('gives the planner epic with the vague comment that verifyEvaluation accepts as a quote', async () => {
    const j = jira();
    const p = await j.createSample('PW', LOADER, EMPTY, save);
    const s = await j.getEpicSnapshot(p.issues.planner!.key);
    expect(s).toMatchObject({ isSample: true, hoursRead: true, company: PARCELWISE.company });
    const rewrite = s.issues.find((i) => i.key === p.issues['planner-rewrite']!.key)!;
    expect(rewrite.comments.map((c) => [c.author.key, c.created, c.body, c.byApp])).toEqual(
      EPICS[0]!.issues.find((i) => i.ref === 'planner-rewrite')!.comments.map((c) => [c.author.key, c.created, c.body, false]),
    );
    const quote = { issue: rewrite.key, text: "tried a few things, the obvious ones didn't help much" };
    const e = verifyEvaluation({
      verdict: 'needs_answer', reason: 'Vague.', evidence: [quote],
      tests: { permitted_purpose: { status: 'missing', quote: null }, technological: { status: 'missing', quote: null }, uncertainty: { status: 'missing', quote: null }, experimentation: { status: 'missing', quote: null } },
      issues: s.issues.map((i) => ({ key: i.key, role: 'research', exclusion_reason: null })), questions: [], info_sought: [],
    }, s);
    expect(e.dropped).toEqual([]);
    expect(e.evidence[0]!.source).toMatchObject({ kind: 'comment', author: { key: 'sample:ben-okoro' }, date: '2026-05-15T19:40:00Z' });
  });
});

describe('WriteLimiter', () => {
  const limiter = () => {
    const state = { now: 0, slept: [] as number[] };
    const l = new WriteLimiter(() => state.now, async (ms) => { state.slept.push(ms); state.now += ms; });
    return { l, state };
  };

  it('lets 20 writes on a ticket through at once and makes the 21st wait for the 2 s window', async () => {
    const { l, state } = limiter();
    for (let k = 0; k < 20; k++) await l.wait('PW-1');
    expect(state.slept).toEqual([]);
    await l.wait('PW-1');
    expect(state.slept).toEqual([2000]);
  });

  it('counts each ticket on its own', async () => {
    const { l, state } = limiter();
    for (let k = 0; k < 20; k++) await l.wait('PW-1');
    await l.wait('PW-2');
    expect(state.slept).toEqual([]);
  });

  it('keeps a ticket under 100 writes every 30 s', async () => {
    const { l, state } = limiter();
    for (let k = 0; k < 100; k++) { await l.wait('PW-1'); state.now += 150; }
    expect(state.slept).toEqual([]);
    await l.wait('PW-1');
    expect(state.slept).toEqual([30_000 - 100 * 150]);
  });
});
