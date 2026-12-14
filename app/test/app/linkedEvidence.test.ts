// Linked evidence from Teamwork Graph. The ticket block requests it when it opens, on behalf
// of the viewer: what arrives is stored with upsertLinks and each new link leaves a `link` row. If new links
// appeared and the epic is in `Needs an answer`, an evaluation is requested with reason `links`.
import { describe, expect, it } from 'vitest';
import { linkSourceId, loadLinkedEvidence } from '../../src/app/linkedEvidence';
import { evaluateEpicWith } from '../../src/app/evaluateEpic';
import type { LinkedItem, Verdict, Viewer } from '../../src/core/types';
import { ANA, KIM, codeOf, world } from './world';
import { EPIC, askExperimentation, planner, says, testCore as evalCore } from './scenario';

const PR_TITLE = 'PW-1502 Rewrite planner core with parallel local search';

function pr(n: number, over: Partial<LinkedItem> = {}): LinkedItem {
  return {
    issue: 'PW-1502', kind: 'pull_request', id: `ari:cloud:github::pull-request/acme/planner/${n}`, title: `${PR_TITLE}, try ${n}`,
    state: 'DECLINED', detail: null, url: `https://github.com/acme/planner/pull/${n}`, author: 'Ben Okoro', date: '2026-05-12T10:00:00.000Z', ...over,
  };
}

const deployment: LinkedItem = {
  issue: 'PW-1502', kind: 'deployment', id: 'ari:cloud:deploy::deployment/planner/88', title: 'production-eu', state: 'SUCCESSFUL',
  detail: 'PRODUCTION', url: 'https://ci.example.com/deploy/88', author: null, date: '2026-05-20T08:00:00.000Z',
};

async function setup(o: { verdict?: Verdict; active?: boolean } = {}) {
  const w = world();
  w.f.jira.setEpic(planner());
  if (o.active !== false) await w.settings({ activeProjects: ['PW'] });
  if (o.verdict) await w.comp(EPIC, { verdict: o.verdict });
  const viewer = w.viewer();
  return {
    w, f: w.f,
    load: (issueKey = 'PW-1502', v: Viewer = viewer) => loadLinkedEvidence(w.d, v, issueKey),
    linkRows: () => w.f.store.state.ledger.filter((r) => r.kind === 'link'),
    stored: () => w.f.store.getLinks(EPIC),
    linkEvaluations: () => w.f.queue.messages.filter((m) => m.msg.t === 'evaluate' && m.msg.reason === 'links'),
  };
}

describe('loadLinkedEvidence: what the viewer sees, stored under the epic', () => {
  it('returns what the graph gives the viewer, with the ticket key, and stores it under the epic', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [pr(1), deployment]);
    expect(await t.load()).toEqual([pr(1), deployment]);
    expect(t.f.graph.calls).toEqual([{ issueId: t.f.jira.issue('PW-1502').id, issueKey: 'PW-1502' }]);
    expect(await t.stored()).toEqual([pr(1), deployment]);
  });

  it('a new link leaves a single link row, even if the block opens twice', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [pr(1), pr(2)]);
    await t.load();
    await t.load();
    const rows = t.linkRows();
    expect(rows.map((r) => [r.epic, r.issue, r.text])).toEqual([
      [EPIC, 'PW-1502', `Pull request: ${PR_TITLE}, try 1. Closed without merge`],
      [EPIC, 'PW-1502', `Pull request: ${PR_TITLE}, try 2. Closed without merge`],
    ]);
    expect(rows[0]).toMatchObject({ author: { name: 'Ben Okoro' }, jiraDate: '2026-05-12T10:00:00.000Z', supersedes: null });
    expect(new Set(rows.map((r) => r.sourceId)).size).toBe(2);
  });

  it('the same pull request linked to two tickets of the epic leaves a row on each ticket', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [pr(1)]).set('PW-1501', [pr(1, { issue: 'PW-1501' })]);
    await t.load('PW-1502');
    await t.load('PW-1501');
    expect(t.linkRows().map((r) => r.issue)).toEqual(['PW-1502', 'PW-1501']);
    expect((await t.stored()).map((l) => l.issue)).toEqual(['PW-1502', 'PW-1501']);
  });

  it('a very long id is stored by its hash: the row fits in source_id (512)', () => {
    const long = pr(1, { id: `ari:${'x'.repeat(900)}` });
    expect(linkSourceId(long)).toMatch(/^link:PW-1502:pull_request:sha256:[0-9a-f]{64}$/);
    expect(linkSourceId(pr(1))).toBe('link:PW-1502:pull_request:ari:cloud:github::pull-request/acme/planner/1');
  });

  it('a deployment leaves its row with the environment and the state', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [deployment]);
    await t.load();
    expect(t.linkRows().map((r) => r.text)).toEqual(['Deployment: production-eu (PRODUCTION). Successful']);
  });

  it('if the row could not be written, the link is still new and the row goes in on the next open', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [pr(1)]);
    t.f.store.faults.fail('appendLedger');
    expect(await t.load()).toEqual([pr(1)]);
    expect(t.linkRows()).toHaveLength(0);
    await t.load();
    expect(t.linkRows()).toHaveLength(1);
    expect(await t.stored()).toEqual([pr(1)]);
  });

  it('a second person who sees fewer links does not delete the stored ones, and sees only their own', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [pr(1), pr(2)]);
    await t.load();
    t.f.graph.set('PW-1502', [pr(1)]);
    expect(await t.load('PW-1502', t.w.viewer({ person: KIM }))).toEqual([pr(1)]);
    expect(await t.stored()).toEqual([pr(1), pr(2)]);
    expect(t.linkRows()).toHaveLength(2);
  });

  it('unavailable deletes nothing, does not throw and leaves no rows', async () => {
    const t = await setup({ verdict: 'needs_answer' });
    t.f.graph.set('PW-1502', [pr(1)]);
    await t.load();
    t.f.queue.take();
    t.f.graph.set('PW-1502', 'unavailable');
    expect(await t.load()).toBe('unavailable');
    expect(await t.stored()).toEqual([pr(1)]);
    expect(t.linkRows()).toHaveLength(1);
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('if the graph throws, it answers unavailable without throwing and without touching anything', async () => {
    const t = await setup({ verdict: 'needs_answer' });
    t.f.graph.faults.fail('linkedEvidence');
    expect(await t.load()).toBe('unavailable');
    expect(t.f.store.state.links).toHaveLength(0);
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('if saving fails, it still shows what arrived and tries again on the next open', async () => {
    const t = await setup();
    t.f.graph.set('PW-1502', [pr(1)]);
    t.f.store.faults.fail('upsertLinks');
    expect(await t.load()).toEqual([pr(1)]);
    expect(t.f.store.state.links).toHaveLength(0);
    await t.load();
    expect(await t.stored()).toEqual([pr(1)]);
    expect(t.linkRows()).toHaveLength(1);
  });

  it('a ticket the viewer cannot see is FORBIDDEN and the graph is not queried', async () => {
    const t = await setup();
    t.f.jira.hiddenFromUser.add('PW-1502');
    expect(await codeOf(t.load())).toBe('FORBIDDEN');
    expect(await codeOf(t.load('NOPE-1'))).toBe('FORBIDDEN');
    expect(t.f.graph.calls).toHaveLength(0);
  });

  it('out of scope (project not activated) does not query the graph or store anything', async () => {
    const t = await setup({ active: false });
    t.f.graph.set('PW-1502', [pr(1)]);
    expect(await t.load()).toBe('unavailable');
    expect(t.f.graph.calls).toHaveLength(0);
    expect(t.f.store.state.links).toHaveLength(0);
  });

  it('a ticket without an epic does not query the graph or store anything', async () => {
    const t = await setup();
    t.w.brief({ key: 'PW-9', id: '10009', epicKey: null });
    t.f.graph.set('PW-9', [pr(1, { issue: 'PW-9' })]);
    expect(await t.load('PW-9')).toBe('unavailable');
    expect(t.f.graph.calls).toHaveLength(0);
    expect(t.f.store.state.links).toHaveLength(0);
  });
});

describe('loadLinkedEvidence: new links on an epic waiting for an answer', () => {
  it('request an evaluation with reason links, only once', async () => {
    const t = await setup({ verdict: 'needs_answer' });
    t.f.graph.set('PW-1502', [pr(1)]);
    await t.load();
    expect(t.linkEvaluations()).toEqual([{ msg: { t: 'evaluate', epic: EPIC, reason: 'links' }, delaySeconds: 0, serialKey: EPIC }]);
    t.f.queue.take();
    t.f.clock.advance({ minutes: 10 });
    await t.load();
    expect(t.f.queue.messages).toHaveLength(0);
  });

  it('with another result, or no result yet, they do not request an evaluation', async () => {
    for (const verdict of ['proof_on_file', 'routine', undefined] as const) {
      const t = await setup({ verdict });
      t.f.graph.set('PW-1502', [pr(1)]);
      await t.load();
      expect(t.f.queue.messages, String(verdict)).toHaveLength(0);
    }
  });

  it('with the evaluation paused they queue nothing, but the links are stored', async () => {
    const t = await setup({ verdict: 'needs_answer' });
    t.w.core.evaluationPaused = true;
    t.f.graph.set('PW-1502', [pr(1)]);
    expect(await t.load()).toEqual([pr(1)]);
    expect(t.f.queue.messages).toHaveLength(0);
    expect(await t.stored()).toEqual([pr(1)]);
  });

  it('if it could not be queued, it still answers with the links', async () => {
    const t = await setup({ verdict: 'needs_answer' });
    t.f.queue.faults.fail('push');
    t.f.graph.set('PW-1502', [pr(1)]);
    expect(await t.load()).toEqual([pr(1)]);
  });

  it('the next evaluation gets the links in the prompt, and a pull request title never passes as a quote', async () => {
    const t = await setup({ verdict: 'needs_answer' });
    t.f.graph.set('PW-1502', [pr(1), pr(2)]);
    await t.load();
    const s = t.f.jira.epics.get(EPIC)!;
    // The model tries to back uncertainty and experimentation with the pull request title
    t.f.llm.returns(says(s, 'proof_on_file', {
      shown: {
        permitted_purpose: ['PW-1502', 'Whatever it takes to get under 2 min at 10k stops'],
        technological: ['PW-1501', 'local search moves, distance matrix is fine'],
        uncertainty: ['PW-1502', `${PR_TITLE}, try 1`],
        experimentation: ['PW-1502', `${PR_TITLE}, try 2`],
      },
    }));
    expect(await evaluateEpicWith(evalCore(), t.w.d, EPIC, 'links')).toEqual({ done: 'needs_answer' });

    const user = t.f.llm.calls[0]!.user;
    expect(user).toContain('"linked_evidence"');
    expect(user).toContain(`${PR_TITLE}, try 1`);
    expect(user).toContain(`${PR_TITLE}, try 2`);
    expect(user).toContain('"state": "DECLINED"');

    const ev = t.f.store.state.evaluations.at(-1)!;
    expect(ev.reason).toBe('links');
    expect(ev.evaluation.verdict).toBe('needs_answer');
    expect(ev.evaluation.tests.uncertainty).toEqual({ status: 'missing', quote: null });
    expect(ev.evaluation.tests.experimentation).toEqual({ status: 'missing', quote: null });
    expect(ev.evaluation.dropped.map((q) => q.text)).toEqual(expect.arrayContaining([`${PR_TITLE}, try 1`, `${PR_TITLE}, try 2`]));
    expect(t.f.store.state.ledger.filter((r) => r.kind === 'quote' && r.text.includes(PR_TITLE))).toHaveLength(0);
    expect(t.f.store.state.components.get(EPIC)!.verdict).toBe('needs_answer');
  });
});

// The evaluation does not store a question equal (same ticket and test) to an open one.
// An evaluation with reason links can replace it with one that names the pull requests.
describe('the evaluation for new links can sharpen the open question', () => {
  const SHARPER = 'In PW-1502 two pull requests were closed without merge. What did each one try, and what did you learn?';

  async function withOpenQuestion() {
    const t = await setup({ verdict: 'needs_answer' });
    await t.f.store.addQuestion({ epic: EPIC, issue: 'PW-1502', test: 'experimentation', text: askExperimentation.text, status: 'open',
      outcome: null, askedAt: '2026-08-01T09:00:00.000Z', askedOf: ANA, commentId: '9000' });
    t.f.graph.set('PW-1502', [pr(1), pr(2)]);
    await t.load();
    const s = t.f.jira.epics.get(EPIC)!;
    t.f.llm.returns(says(s, 'needs_answer', {
      shown: { permitted_purpose: ['PW-1502', 'Whatever it takes to get under 2 min at 10k stops'], technological: ['PW-1501', 'local search moves, distance matrix is fine'] },
      questions: [{ issue: 'PW-1502', test: 'experimentation', text: SHARPER }],
    }));
    return t;
  }
  const open = (t: Awaited<ReturnType<typeof setup>>) => t.f.store.state.questions.filter((q) => q.status === 'open').map((q) => q.text);

  it('with reason links, the new question that names the pull requests replaces the open one and is posted', async () => {
    const t = await withOpenQuestion();
    expect(await evaluateEpicWith(evalCore(), t.w.d, EPIC, 'links')).toEqual({ done: 'needs_answer' });
    expect(open(t)).toEqual([SHARPER]);
    expect(t.f.store.state.questions.find((q) => q.text === askExperimentation.text)).toMatchObject({ status: 'closed', outcome: 'dropped' });
    expect(t.f.jira.questionComments.map((c) => c.qs.map((q) => q.text))).toEqual([[SHARPER]]);
    expect(t.f.store.state.ledger.filter((r) => r.kind === 'question').map((r) => r.text)).toEqual([SHARPER]);
  });

  it('with another reason, the open one stays and nothing new is posted (the usual rule)', async () => {
    const t = await withOpenQuestion();
    expect(await evaluateEpicWith(evalCore(), t.w.d, EPIC, 'event')).toEqual({ done: 'needs_answer' });
    expect(open(t)).toEqual([askExperimentation.text]);
    expect(t.f.jira.questionComments).toHaveLength(0);
  });
});
