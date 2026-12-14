import { describe, expect, it } from 'vitest';
import type { LinkedItem, PanelView } from '../../src/core/types';
import {
  POLL_EVERY_MS, POLL_FOR_MS, answerMode, evaluateAction, headerLozenge, isWorking, linkedItemLine, linksSection,
  panelNotice, queuedAfterSave, testLine,
} from '../../src/frontend/shared/panelLogic';

const base: PanelView = {
  state: 'ready', message: null, epic: { key: 'PW-1500', name: 'Planner speed for 10k-stop days' }, verdict: 'needs_answer',
  reason: 'The comments do not say what was tried.', tests: [], questions: [], canAnswer: true, sampleAnswer: null,
  isSample: false, truncated: false, ledger: [], links: 'not_loaded', hoursHint: null,
};
const view = (patch: Partial<PanelView>): PanelView => ({ ...base, ...patch });

describe('isWorking and polling', () => {
  it('treats queued and evaluating as work in progress', () => {
    expect(isWorking('queued')).toBe(true);
    expect(isWorking('evaluating')).toBe(true);
    expect(isWorking('ready')).toBe(false);
    expect(isWorking('error')).toBe(false);
  });

  it('asks again every 3 seconds, for up to 5 minutes (the loop is pollWhile, in poll.test.ts)', () => {
    expect(POLL_EVERY_MS).toBe(3000);
    expect(POLL_FOR_MS).toBe(300_000);
  });
});

describe('queuedAfterSave: right after a saved answer the block shows Evaluating…', () => {
  it('shows the ticket as queued, with no open question and no Evaluate now', () => {
    const v = queuedAfterSave(view({ state: 'ready', questions: [{ id: 1, text: 'Which alternatives?', askedAt: '2026-05-15T10:00:00Z' }] }));
    expect(v.state).toBe('queued');
    expect(isWorking(v.state)).toBe(true);
    expect(panelNotice(v)?.text).toBe('Evaluating…');
    expect(answerMode(v)).toBe('none');
    expect(evaluateAction(v)).toBeNull();
  });
});

describe('headerLozenge', () => {
  it('shows the verdict when ready', () => {
    expect(headerLozenge(view({ verdict: 'proof_on_file' }))).toEqual({ text: 'Proof on file', appearance: 'success' });
    expect(headerLozenge(view({ verdict: 'needs_answer' }))).toEqual({ text: 'Needs an answer', appearance: 'moved' });
    expect(headerLozenge(view({ verdict: 'routine' }))).toEqual({ text: 'Routine: not claimed', appearance: 'default' });
  });

  it('says Evaluating… while queued or evaluating', () => {
    expect(headerLozenge(view({ state: 'queued' }))).toEqual({ text: 'Evaluating…', appearance: 'inprogress' });
    expect(headerLozenge(view({ state: 'evaluating' }))?.text).toBe('Evaluating…');
  });

  it('shows nothing when the ticket is outside the app', () => {
    expect(headerLozenge(view({ state: 'no_epic', verdict: null }))).toBeNull();
    expect(headerLozenge(view({ state: 'inactive_project', verdict: null }))).toBeNull();
  });

  it('names the other states', () => {
    expect(headerLozenge(view({ state: 'not_evaluated', verdict: null }))?.text).toBe('Not evaluated');
    expect(headerLozenge(view({ state: 'error' }))?.text).toBe('Could not evaluate');
    expect(headerLozenge(view({ state: 'budget_day' }))?.text).toBe('Limit reached');
    expect(headerLozenge(view({ state: 'budget_total' }))?.text).toBe('Limit reached');
    expect(headerLozenge(view({ state: 'paused' }))?.text).toBe('Paused');
  });
});

describe('panelNotice', () => {
  it('uses the server message for states that explain themselves', () => {
    const msg = 'This ticket is not part of an epic. Add it to an epic to track proof.';
    expect(panelNotice(view({ state: 'no_epic', message: msg }))).toEqual({ appearance: 'information', text: msg });
  });

  it('falls back to the fixed texts when the server sends none', () => {
    expect(panelNotice(view({ state: 'error', message: null }))).toEqual({ appearance: 'error', text: 'Could not evaluate. Try again.' });
    expect(panelNotice(view({ state: 'budget_day', message: null }))?.text).toBe('Daily evaluation limit reached. It resets tomorrow.');
    expect(panelNotice(view({ state: 'budget_total', message: null }))?.text).toBe('This site reached its evaluation limit.');
    expect(panelNotice(view({ state: 'paused', message: null }))?.text).toBe('Evaluation is paused.');
    expect(panelNotice(view({ state: 'inactive_project', message: null }))?.text)
      .toBe('Uncertainty Ledger is not active in this project. A Jira admin can activate it in the app settings.');
  });

  it('says Evaluating… while waiting', () => {
    expect(panelNotice(view({ state: 'evaluating' }))).toEqual({ appearance: 'information', text: 'Evaluating…' });
  });

  it('shows no notice when there is a result', () => {
    expect(panelNotice(view({ state: 'ready' }))).toBeNull();
  });
});

describe('evaluateAction', () => {
  it('offers Evaluate now when there is nothing running', () => {
    expect(evaluateAction(view({ state: 'ready' }))).toEqual({ label: 'Evaluate now' });
    expect(evaluateAction(view({ state: 'not_evaluated' }))).toEqual({ label: 'Evaluate now' });
  });

  it('offers Try again after an error', () => {
    expect(evaluateAction(view({ state: 'error' }))).toEqual({ label: 'Try again' });
  });

  it('offers nothing where an evaluation cannot or must not start', () => {
    for (const state of ['no_epic', 'inactive_project', 'queued', 'evaluating', 'budget_day', 'budget_total', 'paused'] as const) {
      expect(evaluateAction(view({ state })), state).toBeNull();
    }
  });
});

describe('answerMode', () => {
  const q = [{ id: 1, text: 'What did each approach measure?', askedAt: '2026-05-15T19:41:00Z' }];

  it('shows the answer box when there is a question and the viewer can comment', () => {
    expect(answerMode(view({ questions: q, canAnswer: true }))).toBe('answer');
  });

  it('shows the question without a box when the viewer cannot comment', () => {
    expect(answerMode(view({ questions: q, canAnswer: false }))).toBe('read_only');
  });

  it('shows nothing without questions', () => {
    expect(answerMode(view({ questions: [] }))).toBe('none');
  });
});

describe('testLine', () => {
  const t = { key: 'uncertainty' as const, label: 'Technical uncertainty', quote: null, source: null, backedBy: null };

  it('marks a shown test with its quote and source', () => {
    const line = testLine({ ...t, status: 'shown', quote: 'We don\'t know yet', source: 'PW-1502, May 15' });
    expect(line).toMatchObject({ mark: '✓', appearance: 'success', quote: 'We don\'t know yet', source: 'PW-1502, May 15', detail: null });
  });

  it('says a missing test is not written down yet', () => {
    expect(testLine({ ...t, status: 'missing' })).toMatchObject({ mark: '?', appearance: 'moved', detail: 'Not written down yet.' });
  });

  it('keeps the quote of a missing test when there is one', () => {
    expect(testLine({ ...t, status: 'missing', quote: 'tried a few things', source: 'PW-1502, May 15' }))
      .toMatchObject({ mark: '?', quote: 'tried a few things', detail: null });
  });

  it('marks a test that does not apply', () => {
    expect(testLine({ ...t, status: 'not_applicable' })).toMatchObject({ mark: '–', appearance: 'default', detail: 'Not applicable.' });
  });

  it('carries the related pull requests', () => {
    expect(testLine({ ...t, status: 'missing', backedBy: 'Related: 2 pull requests closed without merge' }).backedBy)
      .toBe('Related: 2 pull requests closed without merge');
  });
});

describe('linked evidence', () => {
  const pr: LinkedItem = { issue: 'PW-1502', kind: 'pull_request', id: 'ari:pr:2207', title: 'Parallel 2-opt moves', state: 'DECLINED',
    detail: null, url: 'https://github.com/x/y/pull/2207', author: 'Ben Okoro', date: '2026-05-12T10:00:00Z' };

  it('describes a pull request closed without merge', () => {
    expect(linkedItemLine(pr)).toBe('Pull request: Parallel 2-opt moves. Closed without merge · May 12, 2026 · Ben Okoro');
  });

  it('describes merged and open pull requests, deployments and teams', () => {
    expect(linkedItemLine({ ...pr, state: 'MERGED', author: null, date: null })).toBe('Pull request: Parallel 2-opt moves. Merged');
    expect(linkedItemLine({ ...pr, state: 'OPEN', author: null, date: null })).toBe('Pull request: Parallel 2-opt moves. Open');
    expect(linkedItemLine({ ...pr, kind: 'deployment', title: 'planner-service #88', state: 'SUCCESSFUL', detail: 'production', author: null, date: null }))
      .toBe('Deployment: planner-service #88 (production). Successful');
    expect(linkedItemLine({ ...pr, kind: 'deployment', title: 'production-eu', state: 'ROLLED_BACK', detail: 'PRODUCTION', author: null, date: '2026-05-20T08:00:00Z' }))
      .toBe('Deployment: production-eu (PRODUCTION). Rolled back · May 20, 2026');
    expect(linkedItemLine({ ...pr, kind: 'deployment', title: 'qa', state: 'WEIRD', detail: null, author: null, date: null }))
      .toBe('Deployment: qa. State unknown');
    expect(linkedItemLine({ ...pr, kind: 'team', title: 'Routing team', state: '', author: null, date: null })).toBe('Team: Routing team');
  });

  it('reads the links of the view', () => {
    expect(linksSection('not_loaded')).toEqual({ kind: 'loading' });
    expect(linksSection('unavailable')).toEqual({ kind: 'message', text: 'Linked evidence is not available on this site.' });
    // 2026-12-10: with GitHub connected, the graph hides the pull requests the viewer cannot see; the text must not
    // say that GitHub needs to be connected, nor reveal that something is hidden
    expect(linksSection([])).toEqual({ kind: 'message', text: 'No linked pull requests or deployments you can see yet. They show up here once GitHub or Bitbucket is connected to Jira and your account has access to them.' });
    expect(linksSection([pr])).toEqual({ kind: 'list', items: [{ key: 'ari:pr:2207', text: linkedItemLine(pr), url: pr.url }] });
  });
});
