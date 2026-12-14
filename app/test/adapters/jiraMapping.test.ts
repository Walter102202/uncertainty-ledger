// Pure mapping of the Jira REST responses.
// The responses are in test/fixtures/jira/ (see its README: they currently come from the documentation examples).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adfToText, isSecured, mapIssue, textToAdf, toIso, toJiraDate } from '../../src/adapters/forge/adf';
import { sampleToSnapshot } from '../../src/core/sample/parcelwise';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fx = (name: string): any => JSON.parse(readFileSync(new URL(`../fixtures/jira/${name}`, import.meta.url), 'utf8'));

const BEN = { key: '5b10ac8d82e05b22cc7d4ef5', name: 'Ben Okoro' };
const SARA = { key: '5b109f2e9729b51b54dc274d', name: 'Sara Whitcombe' };
const MIA = { key: '5b10a2844c20165700ede21g', name: 'Mia Krystof' };

const demo2Comments = () => [...fx('comments-DEMO-2-p1.json').comments, ...fx('comments-DEMO-2-p2.json').comments];

describe('adfToText', () => {
  it('turns a comment with a mention, a list and a code block into readable plain text', () => {
    const body = fx('comments-DEMO-2-p1.json').comments[0].body;
    expect(adfToText(body)).toBe(
      "@Sara Whitcombe tried a few things, the obvious ones didn't help much:\n" +
      '- caching the distance matrix\n' +
      '- parallel 2-opt\n' +
      'npm run bench -- --stops 10000\n' +
      '# 9m12s',
    );
  });

  it('keeps headings and paragraphs on their own lines and drops marks', () => {
    expect(adfToText(fx('epic-DEMO-1.json').fields.description)).toBe('Goal\nDispatchers need a plan in under 2 minutes at 10k stops.');
    expect(adfToText(fx('issue-DEMO-2.json').fields.description)).toBe('Whatever it takes to get under 2 min at 10k stops.');
  });

  it('reads the other common nodes as text', () => {
    const doc = {
      type: 'doc', version: 1, content: [
        { type: 'orderedList', attrs: { order: 3 }, content: [
          { type: 'listItem', content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'first' }] },
            { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'nested' }] }] }] },
          ] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'second' }] }] },
        ] },
        { type: 'paragraph', content: [
          { type: 'text', text: 'line one' }, { type: 'hardBreak' }, { type: 'text', text: 'line two ' },
          { type: 'emoji', attrs: { shortName: ':tada:', text: '🎉' } }, { type: 'text', text: ' see ' },
          { type: 'inlineCard', attrs: { url: 'https://github.com/acme/planner/pull/2231' } },
          { type: 'text', text: ' ' }, { type: 'status', attrs: { text: 'BLOCKED', color: 'red' } },
          { type: 'text', text: ' on ' }, { type: 'date', attrs: { timestamp: '1781222400000' } },
        ] },
        { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }] },
        { type: 'rule' },
        { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'abc', type: 'file', collection: '' } }] },
        { type: 'table', content: [
          { type: 'tableRow', content: [
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'stops' }] }] },
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'time' }] }] },
          ] },
          { type: 'tableRow', content: [
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '10k' }] }] },
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1m48s' }] }] },
          ] },
        ] },
        { type: 'panel', attrs: { panelType: 'info' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'in a panel' }] }] },
        { type: 'mysteryNode', content: [{ type: 'text', text: 'unknown but kept' }] },
      ],
    };
    expect(adfToText(doc)).toBe([
      '3. first',
      '  - nested',
      '4. second',
      'line one',
      'line two 🎉 see https://github.com/acme/planner/pull/2231 BLOCKED on 2026-06-12',
      '> quoted',
      '---',
      'stops | time',
      '10k | 1m48s',
      'in a panel',
      'unknown but kept',
    ].join('\n'));
  });

  it('keeps the visible text of expand titles, media captions and block cards', () => {
    const doc = {
      type: 'doc', version: 1, content: [
        { type: 'expand', attrs: { title: 'Tried alternate cache keys under production traffic' }, content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Inside the section' }] },
          { type: 'nestedExpand', attrs: { title: 'Run 2' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'p95 went up' }] }] },
        ] },
        { type: 'mediaSingle', attrs: { layout: 'center' }, content: [
          { type: 'media', attrs: { id: 'abc', type: 'file', collection: '' } },
          { type: 'caption', content: [{ type: 'text', text: 'Latency before and after' }] },
        ] },
        { type: 'blockCard', attrs: { url: 'https://github.com/acme/planner/pull/2231' } },
        { type: 'embedCard', attrs: { url: 'https://example.com/report', layout: 'center' } },
        { type: 'decisionList', content: [{ type: 'decisionItem', attrs: { state: 'DECIDED' }, content: [{ type: 'text', text: 'Use clusters' }] }] },
      ],
    };
    expect(adfToText(doc)).toBe([
      'Tried alternate cache keys under production traffic',
      'Inside the section',
      'Run 2',
      'p95 went up',
      'Latency before and after',
      'https://github.com/acme/planner/pull/2231',
      'https://example.com/report',
      'Use clusters',
    ].join('\n'));
  });

  it('gives an empty text for a missing body and keeps a plain string as it is', () => {
    expect(adfToText(null)).toBe('');
    expect(adfToText(undefined)).toBe('');
    expect(adfToText('already text')).toBe('already text');
  });
});

describe('textToAdf', () => {
  it('writes one paragraph per line, with empty paragraphs for blank lines', () => {
    expect(textToAdf('Tried 3.\n\n(1) Caching')).toEqual({
      type: 'doc', version: 1, content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Tried 3.' }] },
        { type: 'paragraph', content: [] },
        { type: 'paragraph', content: [{ type: 'text', text: '(1) Caching' }] },
      ],
    });
  });

  it('round-trips through adfToText', () => {
    const text = 'a\n\nb\r\nc';
    expect(adfToText(textToAdf(text))).toBe('a\n\nb\nc');
  });
});

describe('dates', () => {
  it('turns Jira dates with an offset into ISO 8601 in UTC', () => {
    expect(toIso('2026-04-13T10:00:00.000-0300')).toBe('2026-04-13T13:00:00.000Z');
    expect(toIso('2021-01-17T12:34:00.000+0000')).toBe('2021-01-17T12:34:00.000Z');
    expect(toIso('2026-04-13T13:00:00Z')).toBe('2026-04-13T13:00:00.000Z');
  });

  it('writes ISO dates in the format Jira takes for a worklog start', () => {
    expect(toJiraDate('2026-04-07T13:30:00Z')).toBe('2026-04-07T13:30:00.000+0000');
  });

  it('throws on a date it cannot read', () => {
    expect(() => toIso('yesterday')).toThrow();
  });
});

describe('mapIssue', () => {
  it('maps a done story with its fields in UTC', () => {
    const s = mapIssue(fx('issue-DEMO-2.json'), { comments: [], worklogs: [] });
    expect(s).toEqual({
      id: '10002', key: 'DEMO-2', type: 'Story', summary: 'Rewrite planner core',
      description: 'Whatever it takes to get under 2 min at 10k stops.',
      labels: ['perf', 'planner'], components: ['Routing'], status: 'Done', done: true,
      created: '2026-04-13T13:00:00.000Z', resolved: '2026-06-26T21:00:00.000Z', fixVersions: ['2.0'],
      assignee: MIA, comments: [], worklogs: [], descriptionSource: { author: null, date: null },
    });
  });

  it('maps an epic in progress without assignee or description problems', () => {
    const s = mapIssue(fx('epic-DEMO-1.json'));
    expect(s).toMatchObject({ key: 'DEMO-1', type: 'Epic', status: 'In Progress', done: false, resolved: null, assignee: null, comments: [], worklogs: [] });
  });

  it('gives an empty description when Jira has none', () => {
    const raw = fx('search-children-p1.json').issues[1];
    expect(mapIssue(raw).description).toBe('');
  });

  it('leaves out comments restricted to a group or role', () => {
    const s = mapIssue(fx('issue-DEMO-2.json'), { comments: demo2Comments() });
    expect(s.comments.map((c) => c.id)).toEqual(['10100', '10102', '10103']);
  });

  it('maps a human comment that was never edited with updated null', () => {
    const c = mapIssue(fx('issue-DEMO-2.json'), { comments: demo2Comments() }).comments[0]!;
    expect(c).toEqual({
      id: '10100', author: BEN, created: '2026-05-15T19:40:00.000Z', updated: null, updateAuthor: null,
      body: "@Sara Whitcombe tried a few things, the obvious ones didn't help much:\n- caching the distance matrix\n- parallel 2-opt\nnpm run bench -- --stops 10000\n# 9m12s",
      byApp: false,
    });
  });

  it('marks the app question as byApp', () => {
    const c = mapIssue(fx('issue-DEMO-2.json'), { comments: demo2Comments() }).comments[1]!;
    expect(c).toMatchObject({ id: '10102', byApp: true, author: { key: '712020:1a2b3c4d-app', name: 'Uncertainty Ledger' } });
  });

  it('does not mark as byApp a comment by another app account without our question property', () => {
    const raw = { ...demo2Comments()[2], id: '10199', properties: [] };
    const c = mapIssue(fx('issue-DEMO-2.json'), { comments: [raw] }).comments[0]!;
    expect(c.byApp).toBe(false);
  });

  it('does not mark as byApp a person who carries the question property', () => {
    const raw = { ...demo2Comments()[0], id: '10198', properties: [{ key: 'ul.q', value: { v: 1 } }] };
    const c = mapIssue(fx('issue-DEMO-2.json'), { comments: [raw] }).comments[0]!;
    expect(c.byApp).toBe(false);
  });

  it('leaves out Service Management internal notes', () => {
    const raw = { ...demo2Comments()[0], id: '10197', jsdPublic: false };
    const s = mapIssue(fx('issue-DEMO-2.json'), { comments: [raw, demo2Comments()[3]] });
    expect(s.comments.map((c) => c.id)).toEqual(['10103']);
  });

  it('leaves out worklogs restricted to a group or role', () => {
    const [ben, sara] = fx('worklogs-DEMO-2.json').worklogs;
    const s = mapIssue(fx('issue-DEMO-2.json'), { worklogs: [ben, { ...sara, visibility: { type: 'role', value: 'Developers', identifier: 'Developers' } }] });
    expect(s.worklogs.map((w) => w.id)).toEqual(['10200']);
  });

  it('keeps the date and the person of an edit', () => {
    const c = mapIssue(fx('issue-DEMO-2.json'), { comments: demo2Comments() }).comments[2]!;
    expect(c).toMatchObject({ id: '10103', author: SARA, created: '2026-06-26T18:30:00.000Z', updated: '2026-06-27T12:00:00.000Z', updateAuthor: BEN, byApp: false });
  });

  it('maps worklogs with seconds, start and last update in UTC', () => {
    const s = mapIssue(fx('issue-DEMO-2.json'), { worklogs: fx('worklogs-DEMO-2.json').worklogs });
    expect(s.worklogs).toEqual([
      { id: '10200', author: BEN, started: '2026-04-13T14:00:00.000Z', seconds: 86400, updated: '2026-04-13T14:05:00.000Z' },
      { id: '10201', author: SARA, started: '2026-05-18T15:00:00.000Z', seconds: 28800, updated: '2026-05-19T11:00:00.000Z' },
    ]);
  });

  it('gives a placeholder person when Jira sends no author', () => {
    const raw = { ...demo2Comments()[0], author: undefined, updateAuthor: undefined };
    const c = mapIssue(fx('issue-DEMO-2.json'), { comments: [raw] }).comments[0]!;
    expect(c.author).toEqual({ key: 'unknown', name: 'Unknown user' });
  });
});

// 2026-12-09: who wrote the description. descriptionEdit is what the field's edit history said:
// null if Jira read it and there are no edits, the last edit if there are, and absent if it could not be read
describe('mapIssue: who wrote the description', () => {
  const LIA = { accountId: 'acc-lia', displayName: 'Lia Park' };
  const REX = { accountId: 'acc-rex', displayName: 'Rex Hale' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const withPeople = (people: Record<string, unknown>): any => {
    const raw = fx('issue-DEMO-2.json');
    raw.fields = { ...raw.fields, ...people };
    return raw;
  };

  it('a description never edited: the creator and the creation date', () => {
    expect(mapIssue(withPeople({ creator: LIA, reporter: REX }), { descriptionEdit: null }).descriptionSource)
      .toEqual({ author: { key: 'acc-lia', name: 'Lia Park' }, date: '2026-04-13T13:00:00.000Z' });
  });

  it('a description never edited, without creator: the reporter', () => {
    expect(mapIssue(withPeople({ creator: null, reporter: REX }), { descriptionEdit: null }).descriptionSource)
      .toEqual({ author: { key: 'acc-rex', name: 'Rex Hale' }, date: '2026-04-13T13:00:00.000Z' });
    expect(mapIssue(withPeople({}), { descriptionEdit: null }).descriptionSource)
      .toEqual({ author: null, date: '2026-04-13T13:00:00.000Z' });
  });

  it('a description edited later: the author and the date of the last edit', () => {
    const edit = { author: BEN, date: '2026-05-02T12:00:00.000Z' };
    expect(mapIssue(withPeople({ creator: LIA }), { descriptionEdit: edit }).descriptionSource).toEqual(edit);
  });

  it('without the history: unknown, never the creator or the creation date', () => {
    expect(mapIssue(withPeople({ creator: LIA, reporter: REX })).descriptionSource).toEqual({ author: null, date: null });
  });
});

describe('isSecured', () => {
  it('spots a ticket with a security level', () => {
    const [demo2, demo3] = fx('search-children-p1.json').issues;
    expect(isSecured(demo3)).toBe(true);
    expect(isSecured(demo2)).toBe(false);
    expect(isSecured(fx('epic-DEMO-1.json'))).toBe(false);
  });
});

describe('mapIssue on sample tickets', () => {
  const declared = sampleToSnapshot('planner');
  const rewrite = () => fx('sample-search-children.json').issues[1];
  const comments = () => fx('sample-comments-PW-3.json').comments;

  it('gives the loaded comment its declared author and date, without the header, and byApp false', () => {
    const c = mapIssue(rewrite(), { comments: comments() }).comments[0]!;
    expect(c).toEqual({
      id: '10300', author: { key: 'sample:ben-okoro', name: 'Ben Okoro' }, created: '2026-05-15T19:40:00Z',
      updated: null, updateAuthor: null, body: "tried a few things, the obvious ones didn't help much", byApp: false,
    });
  });

  it('gives a loaded ticket the declared author and date of its description, without the history', () => {
    const d = declared.issues.find((i) => i.summary === 'Rewrite planner core')!;
    expect(d.descriptionSource.author?.key).toMatch(/^sample:/);
    expect(mapIssue(rewrite()).descriptionSource).toEqual(d.descriptionSource);
    expect(mapIssue(fx('sample-epic-PW-1.json')).descriptionSource).toEqual(declared.epic.descriptionSource);
  });

  it('a loaded ticket whose description was changed in Jira takes the author and date of that edit', () => {
    const raw = rewrite();
    raw.fields.description = textToAdf('Edited by the reviewer after the load.');
    const edit = { author: { key: 'acc-judge', name: 'Judge Reviewer' }, date: '2026-12-09T15:00:00.000Z' };
    expect(mapIssue(raw, { descriptionEdit: edit }).descriptionSource).toEqual(edit);
    expect(mapIssue(raw).descriptionSource).toEqual({ author: null, date: null });
  });

  it('keeps the app question as byApp and the reviewer answer with its real author and date', () => {
    const [, question, answer] = mapIssue(rewrite(), { comments: comments() }).comments;
    expect(question).toMatchObject({ id: '10301', byApp: true });
    expect(answer).toEqual({
      id: '10302', author: { key: '5d1e2f3a4b5c6d7e8f9a0b1c', name: 'Judge Reviewer' }, created: '2026-12-09T15:10:00.000Z',
      updated: null, updateAuthor: null, body: 'we tried several approaches and picked the best one', byApp: false,
    });
  });

  it('applies the declared type, dates, status, versions and hours, and hides the loader labels', () => {
    const s = mapIssue(rewrite(), { comments: [], worklogs: fx('worklogs-DEMO-2.json').worklogs });
    const d = declared.issues.find((i) => i.summary === 'Rewrite planner core')!;
    expect(s).toMatchObject({
      id: '10032', key: 'PW-3', type: d.type, summary: d.summary, description: d.description,
      labels: d.labels, status: 'Done', done: true, created: d.created, resolved: d.resolved, fixVersions: d.fixVersions,
      assignee: { key: '5c0a1b2c3d4e5f6a7b8c9d0e', name: 'Demo Admin' },
    });
    expect(s.worklogs).toEqual(d.worklogs);
  });

  it('applies the declared data to the sample epic', () => {
    const s = mapIssue(fx('sample-epic-PW-1.json'), { comments: [], worklogs: [] });
    expect(s).toMatchObject({
      key: 'PW-1', type: 'Epic', labels: declared.epic.labels, fixVersions: declared.epic.fixVersions,
      created: declared.epic.created, resolved: declared.epic.resolved, status: 'Done', done: true, worklogs: [],
    });
  });

  it('treats a sample mark that names another ticket as a normal comment', () => {
    const raw = { ...comments()[0], properties: [{ key: 'ul.sample', value: { ref: 'planner-profile', n: 1 } }] };
    const c = mapIssue(rewrite(), { comments: [raw] }).comments[0]!;
    expect(c).toMatchObject({ id: '10300', byApp: false, created: '2026-12-09T14:00:20.000Z', author: { name: 'Uncertainty Ledger' } });
  });
});
