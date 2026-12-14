import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueuePort } from '../../src/ports';
import { onJiraEvent, onLifecycle, onSchedule, toJiraEvent } from '../../src/entry/triggers';
import { makeForgeQueue } from '../../src/adapters/forge/queue';
import { epicSnapshot, issueSnap } from '../fakes';
import { world } from '../app/world';

afterEach(() => { vi.restoreAllMocks(); });

// Payloads shaped like the Forge docs for Jira events (events-reference/jira, read on 2026-12-08)
const issue = (key: string, id = `id-${key}`) => ({ id, key, fields: { summary: 's' } });
const commented = (key: string, o: { selfGenerated?: boolean } = {}) => ({
  eventType: 'avi:jira:commented:issue', selfGenerated: o.selfGenerated ?? false, issue: issue(key), atlassianId: 'acc-ben',
  comment: { id: '10050', author: { accountId: 'acc-ben' }, body: 'x', created: '2026-12-08T10:00:00.000Z', updated: '2026-12-08T10:00:00.000Z', jsdPublic: true },
});
const updated = (key: string, items: Record<string, unknown>[], o: { selfGenerated?: boolean } = {}) => ({
  eventType: 'avi:jira:updated:issue', selfGenerated: o.selfGenerated ?? false, issue: issue(key), changelog: { id: '1', items },
});
const worklog = (eventType: string, issueId: string) => ({
  eventType, selfGenerated: false, worklog: { id: '700', issueId, author: { accountId: 'acc-ben' }, started: '2026-12-08T09:00:00.000+0000', timeSpentSeconds: 3600 },
});

// avi:jira:deleted:issue, shaped like the events-reference/jira example (read on 2026-12-09): issue.fields.parent { id, key }
const deleted = (key: string, parent: string | null, o: { selfGenerated?: boolean } = {}) => ({
  eventType: 'avi:jira:deleted:issue', selfGenerated: o.selfGenerated ?? false, atlassianId: 'acc-ben',
  issue: { id: `id-${key}`, key, fields: { summary: 's', ...(parent ? { parent: { id: `id-${parent}`, key: parent, fields: { summary: 'Parent Epic' } } } : {}) } },
});

describe('toJiraEvent: Forge payloads to the JiraEvent of ingestEvent', () => {
  it('issue deleted: the key and, if the payload brings it, the parent key', () => {
    expect(toJiraEvent(deleted('PW-1503', 'PW-1500'))).toEqual({ t: 'issue_deleted', issue: 'PW-1503', parentKey: 'PW-1500', self: false });
    expect(toJiraEvent(deleted('PW-1503', null, { selfGenerated: true }))).toEqual({ t: 'issue_deleted', issue: 'PW-1503', parentKey: null, self: true });
    expect(toJiraEvent({ eventType: 'avi:jira:deleted:issue', selfGenerated: false })).toBeNull();
  });

  it('comment created or edited', () => {
    expect(toJiraEvent(commented('PW-1502'))).toEqual({ t: 'comment', issue: 'PW-1502', commentId: '10050', self: false });
    expect(toJiraEvent(commented('PW-1502', { selfGenerated: true }))).toEqual(expect.objectContaining({ self: true }));
  });

  it('comment deleted', () => {
    expect(toJiraEvent({ ...commented('PW-1502'), eventType: 'avi:jira:deleted:comment' })).toEqual({ t: 'comment_deleted', issue: 'PW-1502', commentId: '10050', self: false });
  });

  it('worklog created, updated or deleted: the issue is the id the event brings', () => {
    for (const t of ['avi:jira:created:worklog', 'avi:jira:updated:worklog', 'avi:jira:deleted:worklog']) {
      expect(toJiraEvent(worklog(t, '10002'))).toEqual({ t: 'worklog', issue: '10002', self: false });
    }
  });

  it('issue updated: field ids from the changelog, with Jira labels mapped to the names ingestEvent knows', () => {
    const e = toJiraEvent(updated('PW-1502', [
      { field: 'summary', fieldId: 'summary', from: null, fromString: 'a', to: null, toString: 'b' },
      { field: 'Fix Version', fieldId: 'fixVersions', from: null, fromString: null, to: '1', toString: '1.0' },
      { field: 'priority', fieldId: 'priority', from: '3', fromString: 'Medium', to: '2', toString: 'High' },
    ]));
    expect(e).toEqual({ t: 'issue', issue: 'PW-1502', self: false, fields: ['summary', 'fixVersions', 'priority'], oldParentKey: null });
  });

  it('issue moved to another epic: the parent change brings the epic it left', () => {
    const e = toJiraEvent(updated('PW-1502', [{ field: 'IssueParentAssociation', from: '10600', fromString: 'PW-1600', to: '10500', toString: 'PW-1500' }]));
    expect(e).toEqual({ t: 'issue', issue: 'PW-1502', self: false, fields: ['parent'], oldParentKey: 'PW-1600' });
    const byId = toJiraEvent(updated('PW-1502', [{ field: 'IssueParentAssociation', from: '10600', fromString: null, to: '10500', toString: null }]));
    expect(byId).toEqual(expect.objectContaining({ oldParentKey: '10600' }));
    const added = toJiraEvent(updated('PW-1502', [{ field: 'IssueParentAssociation', from: null, fromString: null, to: '10500', toString: 'PW-1500' }]));
    expect(added).toEqual(expect.objectContaining({ fields: ['parent'], oldParentKey: null }));
  });

  it('anything else, or a payload without its issue, is ignored', () => {
    expect(toJiraEvent({ eventType: 'avi:jira:created:issue', issue: issue('PW-1') })).toBeNull();
    expect(toJiraEvent({ eventType: 'avi:jira:commented:issue', comment: { id: '1' } })).toBeNull();
    expect(toJiraEvent({ eventType: 'avi:jira:created:worklog', worklog: {} })).toBeNull();
    expect(toJiraEvent(null)).toBeNull();
  });
});

async function eventWorld() {
  const w = world();
  w.f.jira.setEpic(epicSnapshot('PW-1500', [issueSnap('PW-1502')]));
  w.f.jira.setEpic(epicSnapshot('PW-1600', [issueSnap('PW-1601')]));
  await w.settings({ activeProjects: ['PW'] });
  return w;
}
const evaluated = (w: Awaited<ReturnType<typeof eventWorld>>) => w.f.queue.messages.map((m) => m.msg);

describe('onJiraEvent: translates and calls ingestEvent, nothing else', () => {
  it('a deleted issue asks to evaluate the epic it was in', async () => {
    const w = await eventWorld();
    await onJiraEvent(() => w.d, deleted('PW-1601', 'PW-1600'));
    expect(evaluated(w)).toEqual([{ t: 'evaluate', epic: 'PW-1600', reason: 'event' }]);
  });

  it('a new comment asks to evaluate its epic, after the event delay', async () => {
    const w = await eventWorld();
    await onJiraEvent(() => w.d, commented('PW-1502'));
    expect(w.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: 'PW-1500', reason: 'event' }, delaySeconds: 20, serialKey: 'PW-1500' }]);
  });

  it('when the evaluation cannot be queued, the log names the epic', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = await eventWorld();
    const d = { ...w.d, queue: makeForgeQueue({ push: async () => { throw new Error('queue down'); } }) };
    await expect(onJiraEvent(() => d, commented('PW-1502'))).resolves.toBeUndefined();
    expect(log.mock.calls.map((c) => String(c[0])).some((l) => l.includes('PW-1500') && l.includes('queue down'))).toBe(true);
  });

  it('what the app wrote itself is ignored', async () => {
    const w = await eventWorld();
    await onJiraEvent(() => w.d, commented('PW-1502', { selfGenerated: true }));
    expect(w.f.queue.messages).toHaveLength(0);
  });

  it('a worklog event finds the epic from the issue id', async () => {
    const w = await eventWorld();
    await onJiraEvent(() => w.d, worklog('avi:jira:created:worklog', 'id-PW-1502'));
    expect(evaluated(w)).toEqual([{ t: 'evaluate', epic: 'PW-1500', reason: 'event' }]);
  });

  it('moving a ticket between epics asks to evaluate both', async () => {
    const w = await eventWorld();
    await onJiraEvent(() => w.d, updated('PW-1502', [{ field: 'IssueParentAssociation', from: 'id-PW-1600', fromString: 'PW-1600', to: 'id-PW-1500', toString: 'PW-1500' }]));
    expect(evaluated(w).map((m) => (m as { epic: string }).epic).sort()).toEqual(['PW-1500', 'PW-1600']);
  });

  it('a change to a field the AI does not read asks nothing', async () => {
    const w = await eventWorld();
    await onJiraEvent(() => w.d, updated('PW-1502', [{ field: 'priority', fieldId: 'priority', from: '3', fromString: 'Medium', to: '2', toString: 'High' }]));
    expect(w.f.queue.messages).toHaveLength(0);
  });

  it('never throws: not with a broken adapter, nor with a payload it does not know', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(onJiraEvent(() => { throw new Error('adapter'); }, commented('PW-1502'))).resolves.toBeUndefined();
    await expect(onJiraEvent(() => world().d, { weird: true })).resolves.toBeUndefined();
  });
});

describe('onLifecycle and onSchedule: they only queue the work', () => {
  function recorder(fail: string[] = []) {
    const pushed: { t: string; serialKey: string | null; delaySeconds: number }[] = [];
    const queue: QueuePort = {
      async push(msg, o) {
        if (fail.includes(msg.t)) throw new Error('queue down');
        pushed.push({ t: msg.t, serialKey: o.serialKey, delaySeconds: o.delaySeconds });
      },
    };
    return { pushed, queue };
  }

  it('install or upgrade: one migrate message, serialized so two migrations never overlap', async () => {
    const r = recorder();
    await onLifecycle(() => r.queue);
    expect(r.pushed).toEqual([{ t: 'migrate', serialKey: 'migrate', delaySeconds: 0 }]);
  });

  it('every hour: migrate (minor versions send no upgrade event) and sweep', async () => {
    const r = recorder();
    await onSchedule(() => r.queue);
    expect(r.pushed).toEqual([{ t: 'migrate', serialKey: 'migrate', delaySeconds: 0 }, { t: 'sweep', serialKey: 'sweep', delaySeconds: 0 }]);
  });

  it('if one push fails the other still goes, and nothing throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = recorder(['migrate']);
    await expect(onSchedule(() => r.queue)).resolves.toBeUndefined();
    expect(r.pushed.map((p) => p.t)).toEqual(['sweep']);
    await expect(onLifecycle(() => { throw new Error('no queue'); })).resolves.toBeUndefined();
  });
});
