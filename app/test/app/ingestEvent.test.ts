import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../src/app/evaluateEpic';
import { ingestEvent } from '../../src/app/ingestEvent';
import { epicSnapshot, issueSnap, makeFakes, newComponent } from '../fakes';
import { EPIC, planner } from './scenario';
import { evaluation } from './build';
import type { Evaluation } from '../../src/core/types';

async function setup() {
  const f = makeFakes();
  f.jira.setEpic(planner());
  f.jira.setEpic(epicSnapshot('PW-2000', [issueSnap('PW-2001')]));
  await f.store.saveSettings({ activeProjects: ['PW'] });
  const requested = () => f.queue.messages.map((m) => (m.msg.t === 'evaluate' ? m.msg.epic : m.msg.t));
  return { f, requested };
}

describe('ingestEvent', () => {
  it('a comment requests an evaluation of its epic with the event delay, serialized per epic', async () => {
    const { f } = await setup();
    await ingestEvent(f, { t: 'comment', issue: 'PW-1502', commentId: '10001', self: false });
    expect(f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: EPIC, reason: 'event' }, delaySeconds: LIMITS.eventDelaySeconds, serialKey: EPIC }]);
    expect(f.store.state.components.has(EPIC)).toBe(true);
  });

  it('a comment on the epic itself, a deleted one or a worklog also request an evaluation', async () => {
    for (const e of [
      { t: 'comment' as const, issue: EPIC, commentId: '1', self: false },
      { t: 'comment_deleted' as const, issue: 'PW-1503', commentId: '2', self: false },
      { t: 'worklog' as const, issue: 'PW-1504', self: false },
    ]) {
      const { f, requested } = await setup();
      await ingestEvent(f, e);
      expect(requested()).toEqual([EPIC]);
    }
  });

  it('self_event_is_ignored', async () => {
    const { f } = await setup();
    await ingestEvent(f, { t: 'comment', issue: 'PW-1502', commentId: '10001', self: true });
    await ingestEvent(f, { t: 'issue', issue: 'PW-1502', self: true, fields: ['summary'], oldParentKey: null });
    expect(f.queue.messages).toHaveLength(0);
    expect(f.jira.faults.calls).toHaveLength(0);
  });

  it('same_event_twice_enqueues_once', async () => {
    const { f } = await setup();
    const e = { t: 'comment' as const, issue: 'PW-1502', commentId: '10001', self: false };
    await ingestEvent(f, e);
    await ingestEvent(f, e);
    expect(f.queue.messages).toHaveLength(1);
  });

  it('irrelevant_field_change_is_ignored', async () => {
    const { f, requested } = await setup();
    await ingestEvent(f, { t: 'issue', issue: 'PW-1502', self: false, fields: ['assignee', 'priority', 'timeestimate'], oldParentKey: null });
    expect(requested()).toEqual([]);
    for (const field of ['summary', 'description', 'status', 'labels', 'fixVersions', 'issuetype']) {
      const s = await setup();
      await ingestEvent(s.f, { t: 'issue', issue: 'PW-1502', self: false, fields: ['assignee', field], oldParentKey: null });
      expect(s.requested()).toEqual([EPIC]);
    }
  });

  it('parent_change_requests_both_epics', async () => {
    const { f, requested } = await setup();
    f.jira.moveIssue('PW-1503', 'PW-2000');
    await ingestEvent(f, { t: 'issue', issue: 'PW-1503', self: false, fields: ['parent'], oldParentKey: EPIC });
    expect(requested()).toEqual([EPIC, 'PW-2000']);
  });

  it('issue_leaving_its_epic_requests_the_old_epic', async () => {
    const { f, requested } = await setup();
    f.jira.moveIssue('PW-1503', null);
    await ingestEvent(f, { t: 'issue', issue: 'PW-1503', self: false, fields: ['parent'], oldParentKey: EPIC });
    expect(requested()).toEqual([EPIC]);
  });

  it('a parent change between stories requests an evaluation of the previous story\'s epic', async () => {
    const { f, requested } = await setup();
    await ingestEvent(f, { t: 'issue', issue: 'PW-2001', self: false, fields: ['parent'], oldParentKey: 'PW-1502' });
    expect(requested()).toEqual([EPIC, 'PW-2000']);
  });

  it('issue_without_epic_is_ignored_without_llm_call', async () => {
    const { f } = await setup();
    f.jira.moveIssue('PW-1505', null);
    await ingestEvent(f, { t: 'comment', issue: 'PW-1505', commentId: '9', self: false });
    expect(f.queue.messages).toHaveLength(0);
    expect(f.llm.calls).toHaveLength(0);
  });

  it('a ticket that does not exist or that the app cannot read is ignored', async () => {
    const { f } = await setup();
    await ingestEvent(f, { t: 'comment', issue: 'XX-1', commentId: '9', self: false });
    expect(f.queue.messages).toHaveLength(0);
  });

  describe('a deleted ticket requests a new evaluation of its epic (avi:jira:deleted:issue)', () => {
    /** Jira no longer has the ticket: it leaves its epic in the double */
    const remove = (f: Awaited<ReturnType<typeof setup>>['f'], epic: string, key: string) => {
      const s = f.jira.epics.get(epic)!;
      s.issues = s.issues.filter((i) => i.key !== key);
    };
    const withIssues = (keys: string[]): Evaluation => ({ ...evaluation('needs_answer'), issues: keys.map((key) => ({ key, role: 'research' as const, exclusionReason: null })) });

    it('with the epic in the event (fields.parent), it requests that one', async () => {
      const { f, requested } = await setup();
      remove(f, EPIC, 'PW-1503');
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: EPIC, self: false });
      expect(f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: EPIC, reason: 'event' }, delaySeconds: LIMITS.eventDelaySeconds, serialKey: EPIC }]);
      expect(requested()).toEqual([EPIC]);
    });

    it('a deleted subtask carries its story as parent: it requests the story\'s epic', async () => {
      const { f, requested } = await setup();
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1599', parentKey: 'PW-1502', self: false });
      expect(requested()).toEqual([EPIC]);
    });

    it('with no parent in the event, it looks for it in the last stored result of each project', async () => {
      const { f, requested } = await setup();
      remove(f, EPIC, 'PW-1503');
      await f.store.upsertComponent(newComponent(EPIC, { latest: withIssues(['PW-1501', 'PW-1503']) }));
      await f.store.upsertComponent(newComponent('PW-2000', { latest: withIssues(['PW-2001']) }));
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: null, self: false });
      expect(requested()).toEqual([EPIC]);
    });

    it('with no parent and no result naming it, it looks for it in the ledger rows of that ticket', async () => {
      const { f, requested } = await setup();
      remove(f, EPIC, 'PW-1503');
      await f.store.appendLedger({ epic: EPIC, issue: 'PW-1503', kind: 'quote', text: 'x', author: { key: 'acc-ana', name: 'Ana' }, jiraDate: null, sourceId: 'comment:1@2026-12-01T00:00:00.000Z', supersedes: null }, '2026-12-08T00:00:00.000Z');
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: null, self: false });
      expect(requested()).toEqual([EPIC]);
    });

    it('does not count the database self-test projects (SELFTEST-*)', async () => {
      const { f, requested } = await setup();
      remove(f, EPIC, 'PW-1503');
      f.jira.setEpic(epicSnapshot('SELFTEST-1', [issueSnap('SELFTEST-2')]));
      await f.store.saveSettings({ activeProjects: ['PW', 'SELFTEST'] });
      await f.store.upsertComponent(newComponent('SELFTEST-1', { latest: withIssues(['PW-1503']) }));
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: null, self: false });
      expect(requested()).toEqual([]);
    });

    it('out of scope (project not activated), or a ticket no stored epic names, requests nothing', async () => {
      const { f, requested } = await setup();
      await f.store.upsertComponent(newComponent(EPIC, { latest: withIssues(['PW-1503']) }));
      await f.store.saveSettings({ activeProjects: [] });
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: null, self: false });
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: EPIC, self: false });
      expect(requested()).toEqual([]);
      await f.store.saveSettings({ activeProjects: ['PW'] });
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-9999', parentKey: null, self: false });
      expect(requested()).toEqual([]);
    });

    it('the deleted epic does not request itself', async () => {
      const { f, requested } = await setup();
      await f.store.upsertComponent(newComponent('PW-2000', { latest: withIssues(['PW-2001']) }));
      f.jira.epics.delete('PW-2000');
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-2000', parentKey: null, self: false });
      expect(requested()).toEqual([]);
    });

    it('what the app generates is ignored, and it never throws', async () => {
      const { f, requested } = await setup();
      await ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: EPIC, self: true });
      expect(requested()).toEqual([]);
      f.store.faults.fail('listComponents');
      await expect(ingestEvent(f, { t: 'issue_deleted', issue: 'PW-1503', parentKey: null, self: false })).resolves.toBeUndefined();
    });
  });

  it('never throws', async () => {
    const { f } = await setup();
    f.jira.faults.fail('getIssueBrief');
    await expect(ingestEvent(f, { t: 'comment', issue: 'PW-1502', commentId: '9', self: false })).resolves.toBeUndefined();
    f.store.faults.fail('markQueued');
    await expect(ingestEvent(f, { t: 'comment', issue: 'PW-1502', commentId: '9', self: false })).resolves.toBeUndefined();
  });
});
