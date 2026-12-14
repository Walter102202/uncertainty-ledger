import { describe, expect, it } from 'vitest';
import { getJob, runSeedJob, startSeed } from '../../src/app/seedSample';
import { getLedgerView } from '../../src/app/views';
import { runStoreSelfTest } from '../../src/adapters/forge/selfTest';
import { PARCELWISE } from '../../src/core/sample/parcelwise';
import { ADA, BEN, FIN, codeOf, rate, world } from './world';

const SEED_EPICS = ['SBX-100', 'SBX-106', 'SBX-112'];   // planner, chat and eta: FakeJira numbers from 100 in SAMPLE_REFS order

async function seedWorld() {
  const w = world({ now: '2026-12-08T12:00:00.000Z' });
  await w.settings({ activeProjects: ['PW'], fiscalYear: 2025, financeAccountIds: [FIN.key] });
  await w.rates([rate(BEN, 100)]);
  w.f.jira.projects = [
    { key: 'SBX', name: 'Sandbox', hasEpicType: true },
    { key: 'SVC', name: 'Service desk', hasEpicType: false },
    { key: 'PW', name: 'Dispatch', hasEpicType: true },
  ];
  w.f.jira.setViewer({ person: ADA, isAdmin: true, projects: ['SBX', 'SVC', 'PW'] });
  return w;
}
const admin = (w: Awaited<ReturnType<typeof seedWorld>>) => w.admin({ projects: ['SBX', 'SVC', 'PW'] });

/** Runs everything in the queue for load jobs */
async function drainSeed(w: Awaited<ReturnType<typeof seedWorld>>) {
  for (const m of w.f.queue.take()) if (m.msg.t === 'job') await runSeedJob(w.d, m.msg.jobId);
}

describe('startSeed', () => {
  // Checked on a demo site (2026-12-09): after the database self-test, the SELFTEST-* sample epics it leaves behind
  // hid the "Load sample data" button and startSeed answered SAMPLE_ELSEWHERE
  it('the store self-test leftovers never block the sample load nor show up in the views', async () => {
    const w = await seedWorld();
    await w.settings({ activeProjects: [] });
    await runStoreSelfTest(w.d.store);
    expect((await w.d.store.listComponents('sample')).some((c) => c.epic.startsWith('SELFTEST-'))).toBe(true);
    const v = w.admin({ projects: ['SBX', 'SVC', 'PW', 'SELFTEST'] });
    const ledger = await getLedgerView(w.d, v, { mode: 'sample' });
    expect(ledger.setup).toBe('empty');
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(await w.d.store.getJob(jobId)).toMatchObject({ kind: 'seed', key: 'SBX' });
  });

  it('only a Jira admin can load sample data', async () => {
    const w = await seedWorld();
    expect(await codeOf(startSeed(w.d, w.finance({ projects: ['SBX'] }), { projectKey: 'SBX' }))).toBe('FORBIDDEN');
    expect(w.f.queue.messages).toHaveLength(0);
  });

  it('a project without the Epic work type gets NO_EPIC_TYPE with what to pick', async () => {
    const w = await seedWorld();
    const err = await startSeed(w.d, admin(w), { projectKey: 'SVC' }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'NO_EPIC_TYPE', message: 'Pick a Jira software project: sample data needs the Epic work type.' });
  });

  it('a project the admin cannot see is FORBIDDEN', async () => {
    const w = await seedWorld();
    expect(await codeOf(startSeed(w.d, admin(w), { projectKey: 'NOPE' }))).toBe('FORBIDDEN');
  });

  it('creates one job for the project and queues it serialized per project', async () => {
    const w = await seedWorld();
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages).toEqual([{ msg: { t: 'job', jobId, item: 0 }, delaySeconds: 0, serialKey: 'seed:SBX' }]);
    expect(await w.d.store.getJob(jobId)).toMatchObject({ kind: 'seed', key: 'SBX', status: 'queued' });
  });

  it('second_seed_click_returns_same_job', async () => {
    const w = await seedWorld();
    const a = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    w.f.clock.advance({ seconds: 30 });
    const b = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(b.jobId).toBe(a.jobId);
    expect(w.f.queue.messages).toHaveLength(1);
  });

  it('stalled_seed_is_requeued_on_click: more than 2 minutes without progress', async () => {
    const w = await seedWorld();
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    w.f.clock.advance({ minutes: 2, seconds: 1 });
    expect((await startSeed(w.d, admin(w), { projectKey: 'SBX' })).jobId).toBe(jobId);
    expect(w.f.queue.messages).toHaveLength(2);
    expect(w.f.queue.messages[1]!.serialKey).toBe('seed:SBX');
    await drainSeed(w);
    w.f.clock.advance({ seconds: 30 });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages.filter((m) => m.msg.t === 'job')).toHaveLength(0);
  });

  it('#5 a click never writes the job: it can only enqueue it again', async () => {
    const w = await seedWorld();
    w.f.jira.faults.fail('createSample');
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    const before = w.f.store.faults.calls.length;
    w.f.clock.advance({ minutes: 3 });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.store.faults.calls.slice(before)).not.toContain('updateJob');
    expect(w.f.queue.messages).toHaveLength(1);
  });

  it('a failed load is queued again on the next click', async () => {
    const w = await seedWorld();
    w.f.jira.faults.fail('createSample');
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    expect((await w.d.store.getJob(jobId))!.status).toBe('failed');
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages).toHaveLength(1);
    await drainSeed(w);
    expect(await getJob(w.d, admin(w), { jobId })).toMatchObject({ status: 'running', progress: 'Evaluating (0 of 3)', error: null });
  });

  it('#16 a load whose message never went out shows as not started, and the next click enqueues it', async () => {
    const w = await seedWorld();
    w.f.queue.faults.fail('push');
    expect(await startSeed(w.d, admin(w), { projectKey: 'SBX' }).then(() => 'ok', () => 'threw')).toBe('threw');
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages).toHaveLength(0);
    w.f.clock.advance({ seconds: 31 });
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'failed', progress: '', error: 'Could not start loading sample data. Try again.' });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages).toHaveLength(1);
  });

  it('sample data already loaded in another project is not loaded again elsewhere', async () => {
    const w = await seedWorld();
    await w.comp('OLD-1', { projectKey: 'OLD', isSample: true });
    const err = await startSeed(w.d, admin(w), { projectKey: 'SBX' }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'SAMPLE_ELSEWHERE', message: 'Sample data is already loaded in another project.' });
    const sees = await startSeed(w.d, w.admin({ projects: ['SBX', 'SVC', 'PW', 'OLD'] }), { projectKey: 'SBX' }).catch((e: Error) => e);
    expect(sees).toMatchObject({ code: 'SAMPLE_ELSEWHERE', message: 'Sample data is already loaded in OLD.' });
  });
});

describe('runSeedJob', () => {
  it('creates the tickets, adds the sample rates and asks to evaluate the three epics', async () => {
    const w = await seedWorld();
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    expect(w.f.jira.sampleCreated).toHaveLength(19);
    expect(w.f.queue.messages.map((m) => m.msg)).toEqual(SEED_EPICS.map((epic) => ({ t: 'evaluate', epic, reason: 'seed' })));
    expect((await w.d.store.listRates()).map((r) => r.person)).toEqual([BEN.key, ...PARCELWISE.rates.map((r) => r.person).sort()]);
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'running', progress: 'Evaluating (0 of 3)', error: null });
  });

  it('marks the three epics as sample data before asking to evaluate them', async () => {
    const w = await seedWorld();
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    const sample = await w.d.store.listComponents('sample');
    expect(sample.map((c) => [c.epic, c.projectKey, c.isSample, c.name])).toEqual(
      SEED_EPICS.map((epic, k) => [epic, 'SBX', true, PARCELWISE.epics[k]!.summary]));
    expect(await w.d.store.listComponents('real')).toHaveLength(0);
  });

  it('an epic that already existed without the sample mark gets it', async () => {
    const w = await seedWorld();
    await w.comp('SBX-100', { projectKey: 'OTHER', isSample: false });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    expect(await w.d.store.getComponent('SBX-100')).toMatchObject({ isSample: true, projectKey: 'SBX' });
  });

  it('seed_does_not_activate_project_or_touch_real_rates', async () => {
    const w = await seedWorld();
    const before = await w.d.store.getSettings();
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    expect(await w.d.store.getSettings()).toEqual(before);
    expect((await w.d.store.listRates()).find((r) => r.person === BEN.key)).toEqual(rate(BEN, 100));
  });

  it('interrupted_seed_resumes_without_duplicates, and says how far it got', async () => {
    const w = await seedWorld();
    w.f.jira.sampleInterruptAfter = 4;
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'failed', progress: 'Creating tickets (4 of 19)', error: 'Could not load sample data. Try again.' });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    const refs = w.f.jira.sampleCreated.map((c) => c.ref);
    expect(refs).toHaveLength(19);
    expect(new Set(refs).size).toBe(19);
    expect((await getJob(w.d, admin(w), { jobId })).progress).toBe('Evaluating (0 of 3)');
  });

  it('never throws, and a finished job does nothing when delivered again', async () => {
    const w = await seedWorld();
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    w.f.jira.faults.fail('createSample', { error: new Error('Jira is down') });
    await expect(runSeedJob(w.d, jobId)).resolves.toBeUndefined();
    await expect(runSeedJob(w.d, 999)).resolves.toBeUndefined();
    w.f.store.faults.fail('getJob');
    await expect(runSeedJob(w.d, jobId)).resolves.toBeUndefined();
  });

  it('the sample stays out of the real ledger view', async () => {
    const w = await seedWorld();
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    await w.comp('PW-1', { verdict: 'needs_answer' });
    const real = await getLedgerView(w.d, w.viewer({ projects: ['SBX', 'PW'] }), { mode: 'real' });
    expect(real.components.map((c) => c.epic)).toEqual(['PW-1']);
  });
});

describe('getJob', () => {
  async function seeded() {
    const w = await seedWorld();
    const { jobId } = await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    return { w, jobId };
  }
  const verdictOn = async (w: Awaited<ReturnType<typeof seedWorld>>, epic: string) => {
    const c = (await w.d.store.getComponent(epic))!;
    await w.d.store.upsertComponent({ ...c, verdict: 'routine', state: 'idle' });
  };

  it('seed_is_ready_only_with_three_verdicts', async () => {
    const { w, jobId } = await seeded();
    await verdictOn(w, 'SBX-100');
    await verdictOn(w, 'SBX-106');
    expect(await getJob(w.d, admin(w), { jobId })).toMatchObject({ status: 'running', progress: 'Evaluating (2 of 3)' });
    await verdictOn(w, 'SBX-112');
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'done', progress: 'Ready', error: null });
  });

  it('a repeated message while the epics are being evaluated does nothing', async () => {
    const { w, jobId } = await seeded();
    const before = w.f.store.faults.calls.length;
    await runSeedJob(w.d, jobId);
    expect(w.f.store.faults.calls.slice(before).filter((m) => m !== 'getJob' && m !== 'getComponent' && m !== 'findLedger')).toEqual([]);
  });

  it('a retry after an evaluation error asks again without rewriting the sample epics', async () => {
    const { w, jobId } = await seeded();
    const c = (await w.d.store.getComponent('SBX-106'))!;
    await w.d.store.upsertComponent({ ...c, state: 'error' });
    w.f.queue.take();
    w.f.clock.advance({ minutes: 6 });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    const before = w.f.store.faults.calls.length;
    await drainSeed(w);
    expect(w.f.store.faults.calls.slice(before)).not.toContain('upsertComponent');
    expect(w.f.queue.messages.filter((m) => m.msg.t === 'evaluate').map((m) => m.serialKey)).toEqual(SEED_EPICS);
    expect((await w.d.store.getComponent('SBX-106'))!.state).toBe('queued');
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'running', progress: 'Evaluating (0 of 3)', error: null });
  });

  it('#8 getJob never hands the interface the job data with epic keys', async () => {
    const { w, jobId } = await seeded();
    expect(Object.keys(await getJob(w.d, admin(w), { jobId })).sort()).toEqual(['error', 'progress', 'status']);
  });

  it('#19 not Ready while the latest evaluation of a sample epic is in error, even with an earlier result', async () => {
    const { w, jobId } = await seeded();
    for (const e of SEED_EPICS) await verdictOn(w, e);
    const c = (await w.d.store.getComponent('SBX-112'))!;
    await w.d.store.upsertComponent({ ...c, state: 'error' });
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'failed', progress: 'Evaluating (3 of 3)', error: 'Evaluation failed for 1 epic. Try again.' });
  });

  it('#20 each new result counts as progress for the 2-minute timer', async () => {
    const { w, jobId } = await seeded();
    w.f.clock.advance({ seconds: 90 });
    await verdictOn(w, 'SBX-100');
    await w.row({ epic: 'SBX-100', issue: 'SBX-100', kind: 'verdict', text: 'Routine: not claimed' });
    w.f.clock.advance({ seconds: 90 });
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'running', progress: 'Evaluating (1 of 3)', error: null });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages.filter((m) => m.msg.t === 'job')).toHaveLength(0);
    w.f.clock.advance({ seconds: 31 });
    expect(await getJob(w.d, admin(w), { jobId })).toEqual({ status: 'failed', progress: 'Evaluating (1 of 3)', error: 'Loading sample data stopped. Try again.' });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    expect(w.f.queue.messages.filter((m) => m.msg.t === 'job')).toHaveLength(1);
  });

  it('a failed evaluation says so, and the next click asks for it again', async () => {
    const { w, jobId } = await seeded();
    await verdictOn(w, 'SBX-100');
    await verdictOn(w, 'SBX-106');
    const c = (await w.d.store.getComponent('SBX-112'))!;
    await w.d.store.upsertComponent({ ...c, state: 'error', verdict: null });
    expect(await getJob(w.d, admin(w), { jobId })).toMatchObject({ status: 'failed', error: 'Evaluation failed for 1 epic. Try again.' });
    w.f.clock.advance({ minutes: 6 });
    await startSeed(w.d, admin(w), { projectKey: 'SBX' });
    await drainSeed(w);
    expect(w.f.queue.messages.map((m) => m.msg)).toContainEqual({ t: 'evaluate', epic: 'SBX-112', reason: 'seed' });
  });

  it('a seed job is for admins only, and an unknown job is NOT_FOUND', async () => {
    const { w, jobId } = await seeded();
    expect(await codeOf(getJob(w.d, w.finance({ projects: ['SBX'] }), { jobId }))).toBe('FORBIDDEN');
    expect(await codeOf(getJob(w.d, admin(w), { jobId: 999 }))).toBe('NOT_FOUND');
  });
});
