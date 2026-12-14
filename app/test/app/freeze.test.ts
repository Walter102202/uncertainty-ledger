import { describe, expect, it } from 'vitest';
import { exportCsv, freezeHash, freezeYear, refreshHours, runHoursJob } from '../../src/app/freeze';
import { confirmComponent } from '../../src/app/confirm';
import { getSectionGView } from '../../src/app/views';
import { getJob } from '../../src/app/seedSample';
import { epicSnapshot, issueSnap } from '../fakes';
import { BEN, FIN, KIM, T26, codeOf, evaluation, hoursRow, moneyWorld, quote as q, world, type World } from './world';

const ALL = ['PW', 'SEC'];
const FY = { mode: 'real' as const, fiscalYear: 2026 };

/** The hash seen by someone who can freeze everything */
async function rightSha(w: World): Promise<string> {
  return (await getSectionGView(w.d, w.finance({ projects: ALL }), FY)).freezeSha!;
}

async function freezeNow(w: World, v = w.finance({ projects: ALL })) {
  const view = await getSectionGView(w.d, v, FY);
  return freezeYear(w.d, v, { ...FY, freezeSha: view.freezeSha! });
}

describe('freezeYear', () => {
  it('frozen_table_keeps_entity_and_heads: only confirmed, unchanged projects, with the entity and the last hash of their chains', async () => {
    const w = await moneyWorld();
    await w.row({ epic: 'PW-1500' });
    await w.row({ epic: 'PW-1500' });
    await w.row({ epic: 'SEC-1', issue: 'SEC-2' });
    await w.row({ epic: 'PW-1700', issue: 'PW-1701' });
    const r = await freezeNow(w);
    const f = (await w.d.store.getFrozen(r.id))!;
    const heads = await w.d.store.heads();
    expect(f.table.rows.map((x) => x.epic).sort()).toEqual(['PW-1500', 'SEC-1']);
    expect(f.entity).toEqual({ name: 'Acme Corp', ein: '12-3456789', businessCode: '541511' });
    expect(f.heads).toEqual({ 'PW-1500': heads['PW-1500'], 'SEC-1': heads['SEC-1'] });
    expect(f).toMatchObject({ fiscalYear: 2026, mode: 'real', at: '2026-06-01T10:00:00.000Z', by: FIN });
    expect(r.sha256).toBe(f.sha256);
    expect(f.sha256).toBe(freezeHash(f.table, f.entity, f.heads));
    expect(r.pending.map((p) => p.epic)).toEqual(['PW-1600', 'PW-1700', 'PW-1800']);
  });

  it('component_changed_after_confirmation_is_left_out_of_freeze', async () => {
    const w = await moneyWorld();
    const r = await freezeNow(w);
    const f = (await w.d.store.getFrozen(r.id))!;
    expect(f.table.rows.map((x) => x.epic)).not.toContain('PW-1800');
    expect(r.pending.find((p) => p.epic === 'PW-1800')).toMatchObject({ kind: 'outdated_confirmation', why: 'Changed since confirmation', hours: 5, totalCents: 50_000 });
  });

  it('freeze_with_stale_sha_is_rejected: a confirmation after the review changes what would be frozen', async () => {
    const w = await moneyWorld();
    const v = w.finance({ projects: ALL });
    const shown = await getSectionGView(w.d, v, FY);
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1700', inputHash: 'h7' });
    const err = await freezeYear(w.d, v, { ...FY, freezeSha: shown.freezeSha! }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'TABLE_CHANGED', message: 'The table changed. Review it again.' });
    expect(await w.d.store.latestFrozen(2026, 'real')).toBeNull();
  });

  it('a new ledger row on a frozen project also changes what would be frozen', async () => {
    const w = await moneyWorld();
    const v = w.finance({ projects: ALL });
    const shown = await getSectionGView(w.d, v, FY);
    await w.row({ epic: 'PW-1500' });
    expect(await codeOf(freezeYear(w.d, v, { ...FY, freezeSha: shown.freezeSha! }))).toBe('TABLE_CHANGED');
  });

  it('finance_viewer_missing_a_project_cannot_freeze_or_export', async () => {
    const w = await moneyWorld();
    const v = w.finance({ projects: ['PW'] });
    expect((await getSectionGView(w.d, v, FY)).freezeSha).toBeNull();
    // Not even with the right hash, the one seen by someone who can freeze
    expect(await codeOf(freezeYear(w.d, v, { ...FY, freezeSha: await rightSha(w) }))).toBe('FORBIDDEN');
    expect(await codeOf(exportCsv(w.d, v, FY))).toBe('FORBIDDEN');
    expect(await w.d.store.latestFrozen(2026, 'real')).toBeNull();
  });

  it('someone outside finance cannot freeze or export, even seeing every project', async () => {
    const w = await moneyWorld();
    const v = w.viewer({ projects: ALL });
    expect((await getSectionGView(w.d, v, FY)).freezeSha).toBeNull();
    expect(await codeOf(freezeYear(w.d, v, { ...FY, freezeSha: await rightSha(w) }))).toBe('FORBIDDEN');
    expect(await codeOf(exportCsv(w.d, v, FY))).toBe('FORBIDDEN');
  });

  it('a Jira admin who sees every project can freeze', async () => {
    const w = await moneyWorld();
    const r = await freezeNow(w, w.admin({ projects: ALL }));
    expect(r.id).toBeGreaterThan(0);
  });

  it('freezing again after a change creates a new table and keeps the previous one', async () => {
    const w = await moneyWorld();
    const first = await freezeNow(w);
    const before = await w.d.store.getFrozen(first.id);
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1700', inputHash: 'h7' });
    const second = await freezeNow(w);
    expect(second.id).not.toBe(first.id);
    expect(await w.d.store.getFrozen(first.id)).toEqual(before);
    expect((await w.d.store.getFrozen(second.id))!.table.rows.map((x) => x.epic)).toContain('PW-1700');
  });

  it('#17 freezing twice always creates a new table, even with the same content', async () => {
    const w = await moneyWorld();
    const a = await freezeNow(w);
    w.f.clock.advance({ minutes: 1 });
    const b = await freezeNow(w);
    expect(b.id).not.toBe(a.id);
    expect((await w.d.store.getFrozen(b.id))!.at).toBe('2026-06-01T10:01:00.000Z');
    expect(await w.d.store.getFrozen(a.id)).toMatchObject({ at: '2026-06-01T10:00:00.000Z' });
  });

  it('the stored fingerprint is the one that was reviewed: table, entity and chain heads', async () => {
    const w = await moneyWorld();
    await w.row({ epic: 'PW-1500' });
    const v = w.finance({ projects: ALL });
    const shown = await getSectionGView(w.d, v, FY);
    const r = await freezeYear(w.d, v, { ...FY, freezeSha: shown.freezeSha! });
    expect(r.sha256).toBe(shown.freezeSha);
    expect((await w.d.store.getFrozen(r.id))!.sha256).toBe(shown.freezeSha);
  });

  it('#12 freezing is rejected while hours for that mode and year are being read', async () => {
    const w = await moneyWorld();
    for (const epic of ['PW-1500', 'PW-1600', 'PW-1700', 'PW-1800', 'SEC-1']) w.f.jira.setEpic(epicSnapshot(epic, []));
    const v = w.finance({ projects: ALL });
    await refreshHours(w.d, v, FY);
    const shown = await getSectionGView(w.d, v, FY);
    const err = await freezeYear(w.d, v, { ...FY, freezeSha: shown.freezeSha! }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'HOURS_RUNNING', message: 'Hours are still being read. Try again in a moment.' });
    await drainHours(w);
    const again = await getSectionGView(w.d, v, FY);
    expect((await freezeYear(w.d, v, { ...FY, freezeSha: again.freezeSha! })).id).toBeGreaterThan(0);
  });

  it('deactivated_project_leaves_the_draft_but_not_frozen_tables', async () => {
    const w = await moneyWorld();
    const r = await freezeNow(w);
    await w.settings({ activeProjects: ['PW'] });
    const draft = await getSectionGView(w.d, w.finance({ projects: ALL }), FY);
    expect(draft.table.total.totalCents).toBe(290_000);
    expect((await w.d.store.getFrozen(r.id))!.table.rows.map((x) => x.epic)).toContain('SEC-1');
  });

  it('the sample table is frozen under the sample company, never with the real EIN', async () => {
    const w = await moneyWorld();
    await w.comp('SBX-1', { projectKey: 'SBX', isSample: true, verdict: 'proof_on_file', inputHash: 'x1', claim: 'confirmed', confirmedInputHash: 'x1',
      latest: evaluation('proof_on_file', { issues: [{ key: 'SBX-2', role: 'research', exclusionReason: null }] }) });
    await w.hours('SBX-1', [hoursRow('SBX-1', 'SBX-2', BEN, 1, T26)]);
    const v = w.finance({ projects: ['PW', 'SEC', 'SBX'] });
    const shown = await getSectionGView(w.d, v, { mode: 'sample', fiscalYear: 2026 });
    const r = await freezeYear(w.d, v, { mode: 'sample', fiscalYear: 2026, freezeSha: shown.freezeSha! });
    expect((await w.d.store.getFrozen(r.id))!.entity).toEqual({ name: 'Parcelwise Inc.', ein: '', businessCode: '' });
  });
});

describe('exportCsv', () => {
  it('#1 exporting a frozen table needs every project in that frozen table, not only in today\'s draft', async () => {
    const w = await moneyWorld();
    await freezeNow(w);
    await w.settings({ activeProjects: ['PW'] });
    expect(await codeOf(exportCsv(w.d, w.finance({ projects: ['PW'] }), FY))).toBe('FORBIDDEN');
    expect((await exportCsv(w.d, w.finance({ projects: ALL }), FY)).csv).toContain('Epic SEC-1');
  });

  it('export_after_settings_change_gives_same_csv: the CSV comes from the frozen table and its entity', async () => {
    const w = await moneyWorld();
    await freezeNow(w);
    const v = w.finance({ projects: ALL });
    const before = await exportCsv(w.d, v, FY);
    await w.settings({ ein: '98-7654321', entityName: 'Renamed Inc.' });
    const after = await exportCsv(w.d, v, FY);
    expect(after).toEqual(before);
    expect(before.csv).toContain('12-3456789');
    expect(before.filename).not.toContain('DRAFT');
  });

  /** moneyWorld with PW-1601 and PW-1602 in Jira; PW-1600 (not confirmed) quotes both in its 49(f) draft */
  async function draftWorld() {
    const w = await moneyWorld();
    for (const [k, key] of ['PW-1601', 'PW-1602'].entries()) {
      w.f.jira.setBrief({ id: `4000${k}`, key, epicKey: 'PW-1600', projectKey: 'PW', done: false, isSample: false, assignee: null, canComment: true });
    }
    await w.comp('PW-1600', { verdict: 'needs_answer', inputHash: 'h6', latest: evaluation('needs_answer', {
      issues: [{ key: 'PW-1601', role: 'research', exclusionReason: null }],
      infoSought: [q('PW-1602', 'Whether the secret solver'), q('PW-1601', 'can plan in 2 minutes')] }) });
    return w;
  }

  it('the DRAFT leaves out 49(f) draft quotes of a ticket the exporter no longer sees', async () => {
    const w = await draftWorld();
    const v = w.finance({ projects: ALL });
    expect((await exportCsv(w.d, v, FY)).csv).toContain('Whether the secret solver can plan in 2 minutes');
    w.f.jira.hiddenFromUser.add('PW-1602');
    const r = await exportCsv(w.d, v, FY);
    expect(r.filename).toContain('DRAFT');
    expect(r.csv).toContain('can plan in 2 minutes');
    expect(r.csv).not.toMatch(/secret solver/);
    // what is stored is not touched
    expect(w.f.store.state.components.get('PW-1600')!.latest!.infoSought).toHaveLength(2);
  });

  it('a frozen table exports as filed, without the per-viewer filter', async () => {
    const w = await draftWorld();
    await w.comp('PW-1500', { verdict: 'proof_on_file', inputHash: 'h1', claim: 'confirmed', confirmedInputHash: 'h1', infoSoughtApproved: 'Approved: whether the secret solver scales',
      latest: evaluation('proof_on_file', { issues: [{ key: 'PW-1502', role: 'research', exclusionReason: null }], infoSought: [q('PW-1602', 'Whether the secret solver')] }) });
    await freezeNow(w);
    w.f.jira.hiddenFromUser.add('PW-1602');
    expect((await exportCsv(w.d, w.finance({ projects: ALL }), FY)).csv).toContain('Approved: whether the secret solver scales');
  });

  it('without a frozen table, exports the current table as a DRAFT', async () => {
    const w = await moneyWorld();
    const r = await exportCsv(w.d, w.finance({ projects: ALL }), FY);
    expect(r.filename).toContain('DRAFT');
    expect(r.filename).toContain('2026');
    expect(r.csv).toContain('12-3456789');
    expect(r.csv).toContain('PW-1600');
  });
});

/** Runs every hours message in the queue */
async function drainHours(w: World) {
  for (const m of w.f.queue.take()) if (m.msg.t === 'job') await runHoursJob(w.d, m.msg.jobId, m.msg.item);
}
const CLAIMED = ['PW-1500', 'PW-1600', 'PW-1700', 'PW-1800', 'SEC-1'];

describe('refreshHours and runHoursJob', () => {
  async function hoursWorld() {
    const w = await moneyWorld();
    await w.comp('PW-1900', { verdict: 'routine' });
    await w.comp('PW-2000', { verdict: 'proof_on_file', claim: 'withdrawn', withdrawnReason: 'x' });
    for (const epic of CLAIMED) w.f.jira.setEpic(epicSnapshot(epic, []));
    return w;
  }
  const fin = (w: World) => w.finance({ projects: ALL });

  it('only finance or an admin can refresh hours', async () => {
    const w = await hoursWorld();
    expect(await codeOf(refreshHours(w.d, w.viewer({ projects: ALL }), FY))).toBe('FORBIDDEN');
    expect(w.f.queue.messages).toHaveLength(0);
  });

  it('creates one job with one message per claimed project, serialized per epic', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    expect(w.f.queue.messages.map((m) => [m.msg.t === 'job' && m.msg.jobId, m.serialKey])).toEqual(CLAIMED.map((epic) => [jobId, epic]));
    expect(new Set(w.f.queue.messages.map((m) => m.msg.t === 'job' && m.msg.item)).size).toBe(5);
  });

  it('finance can follow the hours job, and the interface gets only status, progress and error', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'queued', progress: 'Reading hours (0 of 5)', error: null });
    expect(await codeOf(getJob(w.d, w.viewer({ projects: ALL }), { jobId }))).toBe('FORBIDDEN');
  });

  it('a second click while hours are being read returns the same job without new messages', async () => {
    const w = await hoursWorld();
    const a = await refreshHours(w.d, fin(w), FY);
    w.f.clock.advance({ seconds: 20 });
    const b = await refreshHours(w.d, fin(w), FY);
    expect(b.jobId).toBe(a.jobId);
    expect(w.f.queue.messages).toHaveLength(5);
  });

  it('a click after the job finished reads the hours again', async () => {
    const w = await hoursWorld();
    const a = await refreshHours(w.d, fin(w), FY);
    await drainHours(w);
    const b = await refreshHours(w.d, fin(w), FY);
    expect(b.jobId).toBe(a.jobId);
    expect(w.f.queue.messages).toHaveLength(5);
    expect(await getJob(w.d, fin(w), { jobId: b.jobId })).toMatchObject({ status: 'queued', progress: 'Reading hours (0 of 5)' });
  });

  it('with nothing claimed, the job is done at once', async () => {
    const w = world({ now: '2026-06-01T10:00:00.000Z' });
    await w.settings({ financeAccountIds: [FIN.key] });
    const { jobId } = await refreshHours(w.d, w.finance(), FY);
    expect(await getJob(w.d, w.finance(), { jobId })).toEqual({ status: 'done', progress: 'Hours up to date', error: null });
    expect(w.f.queue.messages).toHaveLength(0);
  });

  it('each item rereads the hours of its epic from Jira, without the model, and the last one closes the job', async () => {
    const w = await hoursWorld();
    w.f.jira.setEpic(epicSnapshot('PW-1500', [issueSnap('PW-1502', { worklogs: [
      { id: 'wl-1', author: BEN, started: T26, updated: T26, seconds: 3 * 3600 },
      { id: 'wl-2', author: KIM, started: T26, updated: T26, seconds: 3600 },
    ] })]));
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    await drainHours(w);
    const hours = (await w.d.store.listHours(2026, 'real')).filter((h) => h.epic === 'PW-1500');
    expect(hours.map((h) => [h.issue, h.worklogId, h.person.key, h.seconds]).sort()).toEqual([
      ['PW-1502', 'wl-1', BEN.key, 10800], ['PW-1502', 'wl-2', KIM.key, 3600],
    ]);
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'done', progress: 'Hours up to date', error: null });
    expect(w.f.llm.calls).toHaveLength(0);
  });

  it('while items are missing, the job says how many are done', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    const [first] = w.f.queue.take();
    if (first?.msg.t === 'job') await runHoursJob(w.d, first.msg.jobId, first.msg.item);
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'running', progress: 'Reading hours (1 of 5)', error: null });
  });

  it('#8 someone who does not see every project in the job gets progress without counts', async () => {
    const w = await hoursWorld();
    const pwOnly = w.finance({ projects: ['PW'] });
    const { jobId } = await refreshHours(w.d, pwOnly, FY);
    expect(await getJob(w.d, pwOnly, { jobId })).toEqual({ status: 'queued', progress: 'Reading hours…', error: null });
    const [first] = w.f.queue.take();
    if (first?.msg.t === 'job') await runHoursJob(w.d, first.msg.jobId, first.msg.item);
    expect(await getJob(w.d, pwOnly, { jobId })).toEqual({ status: 'running', progress: 'Reading hours…', error: null });
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'running', progress: 'Reading hours (1 of 5)', error: null });
  });

  it('#8 the end of the job has no counts either for someone who does not see every project', async () => {
    const w = await hoursWorld();
    w.f.jira.epics.delete('PW-1500');
    w.f.jira.setEpic(epicSnapshot('SEC-1', [], { hoursRead: false }));
    const pwOnly = w.finance({ projects: ['PW'] });
    const { jobId } = await refreshHours(w.d, pwOnly, FY);
    await drainHours(w);
    expect(await getJob(w.d, pwOnly, { jobId })).toEqual({ status: 'failed', progress: 'Reading hours…', error: 'Could not read hours for some projects. Try again.' });
    w.f.jira.setEpic(epicSnapshot('PW-1500', []));
    w.f.clock.advance({ minutes: 1 });
    await refreshHours(w.d, pwOnly, FY);
    await drainHours(w);
    expect(await getJob(w.d, pwOnly, { jobId })).toEqual({ status: 'done', progress: 'Could not read hours for some projects (time tracking is off).', error: null });
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'done', progress: 'Could not read hours for 1 project (time tracking is off).', error: null });
  });

  it('#13 hours Jira did not let us read keep the stored hours, and the job says time tracking is off', async () => {
    const w = await hoursWorld();
    w.f.jira.setEpic(epicSnapshot('PW-1500', [], { hoursRead: false }));
    w.f.jira.setEpic(epicSnapshot('PW-1600', [], { hoursRead: false }));
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    await drainHours(w);
    expect((await w.d.store.listHours(2026, 'real')).filter((h) => h.epic === 'PW-1500')).toHaveLength(1);
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'done', progress: 'Could not read hours for 2 projects (time tracking is off).', error: null });
  });

  it('never throws: a failed read marks the job failed once every item is in', async () => {
    const w = await hoursWorld();
    w.f.jira.epics.delete('PW-1500');
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    for (const m of w.f.queue.take()) if (m.msg.t === 'job') await expect(runHoursJob(w.d, m.msg.jobId, m.msg.item)).resolves.toBeUndefined();
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'failed', progress: 'Reading hours (5 of 5)', error: 'Could not read hours for 1 project. Try again.' });
    expect((await w.d.store.listHours(2026, 'real')).filter((h) => h.epic === 'PW-1500')).toHaveLength(1);
  });

  it('#14 a failed save of an item does not leave the job stuck', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    w.f.store.faults.fail('saveJobItem');
    await drainHours(w);
    expect(await getJob(w.d, fin(w), { jobId })).toMatchObject({ status: 'failed', error: 'Could not read hours for 1 project. Try again.' });
  });

  it('#14 when no save works at all, the job is failed with an error', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    w.f.store.faults.fail('saveJobItem', { times: 2 });
    const [first] = w.f.queue.take();
    if (first?.msg.t === 'job') await expect(runHoursJob(w.d, first.msg.jobId, first.msg.item)).resolves.toBeUndefined();
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'failed', progress: 'Reading hours (0 of 5)', error: 'Could not save the hours progress. Try again.' });
  });

  it('#15 a finished job never goes back to running, whatever was written last', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    await drainHours(w);
    await w.d.store.updateJob(jobId, { status: 'running', progress: 'Reading hours (4 of 5)' });
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'done', progress: 'Hours up to date', error: null });
  });

  it('#16 a job with no progress for 2 minutes is shown as stopped and the next click enqueues it again', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    const [first] = w.f.queue.take();
    if (first?.msg.t === 'job') await runHoursJob(w.d, first.msg.jobId, first.msg.item);
    w.f.clock.advance({ minutes: 2, seconds: 1 });
    expect(await getJob(w.d, fin(w), { jobId })).toMatchObject({ status: 'failed', error: 'Reading hours stopped. Try again.' });
    expect((await refreshHours(w.d, fin(w), FY)).jobId).toBe(jobId);
    expect(w.f.queue.messages).toHaveLength(5);
    await drainHours(w);
    expect(await getJob(w.d, fin(w), { jobId })).toEqual({ status: 'done', progress: 'Hours up to date', error: null });
  });

  it('a message from an earlier round does nothing, not even a Jira read', async () => {
    const w = await hoursWorld();
    await refreshHours(w.d, fin(w), FY);
    const [old] = w.f.queue.take();
    w.f.clock.advance({ minutes: 2, seconds: 1 });
    await refreshHours(w.d, fin(w), FY);
    const reads = w.f.jira.faults.calls.length;
    if (old?.msg.t === 'job') await runHoursJob(w.d, old.msg.jobId, old.msg.item);
    expect(w.f.jira.faults.calls.length).toBe(reads);
  });

  it('#16 a job whose messages never went out is enqueued again by the next click', async () => {
    const w = await hoursWorld();
    w.f.queue.faults.fail('push');
    expect(await refreshHours(w.d, fin(w), FY).then(() => 'ok', () => 'threw')).toBe('threw');
    w.f.clock.advance({ seconds: 31 });
    await refreshHours(w.d, fin(w), FY);
    expect(w.f.queue.messages).toHaveLength(5);
  });

  it('the same item delivered twice reads Jira once', async () => {
    const w = await hoursWorld();
    const { jobId } = await refreshHours(w.d, fin(w), FY);
    const [first] = w.f.queue.take();
    if (first?.msg.t !== 'job') throw new Error('expected a job message');
    await runHoursJob(w.d, first.msg.jobId, first.msg.item);
    w.f.jira.faults.fail('getEpicSnapshot');
    await runHoursJob(w.d, first.msg.jobId, first.msg.item);
    const items = await w.d.store.listJobItems(jobId);
    expect(items).toHaveLength(1);
    expect(items[0]!.result).toMatchObject({ epic: 'PW-1500', ok: true });
  });
});
