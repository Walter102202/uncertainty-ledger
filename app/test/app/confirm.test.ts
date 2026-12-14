import { describe, expect, it } from 'vitest';
import { confirmComponent, withdrawComponent } from '../../src/app/confirm';
import { ADA, codeOf, evaluation, quote, world } from './world';

const T = '2026-06-01T10:00:00.000Z';

async function proofWorld() {
  const w = world({ now: T });
  await w.comp('PW-1500', {
    name: 'Planner speed for 10k-stop days', verdict: 'proof_on_file', inputHash: 'h1',
    latest: evaluation('proof_on_file', { infoSought: [quote('PW-1502', 'Whether local search can hit 2 min'), quote('PW-1502', 'with windows respected')] }),
  });
  return w;
}

describe('confirmComponent', () => {
  it('confirms with name, type and software type, and approves the 49(f) draft as it is now', async () => {
    const w = await proofWorld();
    const v = w.viewer();
    expect(await confirmComponent(w.d, v, { epic: 'PW-1500', inputHash: 'h1', name: 'Planner core', type49d: 'Product', software49e: 'Non-IUS' }))
      .toEqual({ ok: true });
    const c = (await w.d.store.getComponent('PW-1500'))!;
    expect(c).toMatchObject({
      name: 'Planner core', type49d: 'Product', software49e: 'Non-IUS', claim: 'confirmed', withdrawnReason: null,
      confirmedBy: v.person, confirmedAt: T, confirmedInputHash: 'h1',
      infoSoughtApproved: 'Whether local search can hit 2 min with windows respected',
    });
  });

  it('leaves one confirmation row with the viewer as author', async () => {
    const w = await proofWorld();
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    const rows = await w.d.store.findLedger({ epic: 'PW-1500', kind: 'confirmation' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.author).toEqual(w.viewer().person);
    expect(rows[0]!.issue).toBe('PW-1500');
    expect(rows[0]!.text).toContain('Planner speed for 10k-stop days');
  });

  it('keeps name and types when the interface does not send them', async () => {
    const w = await proofWorld();
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    expect(await w.d.store.getComponent('PW-1500')).toMatchObject({ name: 'Planner speed for 10k-stop days', type49d: 'All Others', software49e: null });
  });

  it('a double click leaves a single confirmation row', async () => {
    const w = await proofWorld();
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    expect(await w.d.store.findLedger({ epic: 'PW-1500', kind: 'confirmation' })).toHaveLength(1);
  });

  it.each(['needs_answer', 'routine', null] as const)('a project in %s is NOT_CONFIRMABLE', async (verdict) => {
    const w = world({ now: T });
    await w.comp('PW-1500', { verdict, inputHash: 'h1' });
    expect(await codeOf(confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' }))).toBe('NOT_CONFIRMABLE');
  });

  it('confirm_with_stale_hash_is_rejected', async () => {
    const w = await proofWorld();
    const err = await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'old' }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'STALE', message: 'This project changed. Review it again.' });
    expect(await w.d.store.getComponent('PW-1500')).toMatchObject({ claim: 'unconfirmed', confirmedInputHash: null });
    expect(await w.d.store.findLedger({ epic: 'PW-1500' })).toHaveLength(0);
  });

  it('a viewer who cannot see the Jira project gets FORBIDDEN, and so does an unknown epic', async () => {
    const w = await proofWorld();
    expect(await codeOf(confirmComponent(w.d, w.viewer({ projects: ['OPS'] }), { epic: 'PW-1500', inputHash: 'h1' }))).toBe('FORBIDDEN');
    expect(await codeOf(confirmComponent(w.d, w.viewer(), { epic: 'PW-9', inputHash: 'h1' }))).toBe('FORBIDDEN');
    expect(await w.d.store.getComponent('PW-1500')).toMatchObject({ claim: 'unconfirmed' });
  });

  it('rejects an empty name and types outside the form with BAD_INPUT', async () => {
    const w = await proofWorld();
    const v = w.viewer();
    expect(await codeOf(confirmComponent(w.d, v, { epic: 'PW-1500', inputHash: 'h1', name: '   ' }))).toBe('BAD_INPUT');
    expect(await codeOf(confirmComponent(w.d, v, { epic: 'PW-1500', inputHash: 'h1', type49d: 'Gadget' as never }))).toBe('BAD_INPUT');
    expect(await codeOf(confirmComponent(w.d, v, { epic: 'PW-1500', inputHash: 'h1', software49e: 'SaaS' as never }))).toBe('BAD_INPUT');
  });
});

describe('withdrawComponent', () => {
  it('needs a reason', async () => {
    const w = await proofWorld();
    expect(await codeOf(withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: '  ' }))).toBe('BAD_INPUT');
    expect(await w.d.store.findLedger({ epic: 'PW-1500' })).toHaveLength(0);
  });

  it('takes the project out of the claim and leaves a row with the reason and the viewer', async () => {
    const w = await proofWorld();
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    expect(await withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: 'Funded by a customer contract' })).toEqual({ ok: true });
    expect(await w.d.store.getComponent('PW-1500')).toMatchObject({
      claim: 'withdrawn', withdrawnReason: 'Funded by a customer contract', confirmedInputHash: null, confirmedBy: null,
    });
    const rows = await w.d.store.findLedger({ epic: 'PW-1500', kind: 'confirmation' });
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.text.includes('Funded by a customer contract') && r.author.key === w.viewer().person.key)).toBe(true);
  });

  it('a viewer who cannot see the Jira project gets FORBIDDEN', async () => {
    const w = await proofWorld();
    expect(await codeOf(withdrawComponent(w.d, w.viewer({ projects: [] }), { epic: 'PW-1500', reason: 'x' }))).toBe('FORBIDDEN');
  });

  it('a withdrawn project can be confirmed again', async () => {
    const w = await proofWorld();
    await withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: 'Not sure yet' });
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    expect(await w.d.store.getComponent('PW-1500')).toMatchObject({ claim: 'confirmed', withdrawnReason: null });
  });
});

describe('confirming while an evaluation runs (review #2)', () => {
  it('confirm and withdraw fail with BUSY while an evaluation holds the epic, and change nothing', async () => {
    const w = await proofWorld();
    expect(await w.d.store.tryLockEpic('PW-1500', 'evaluation-token', T)).toBe(true);
    const err = await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: 'BUSY', message: 'Evaluation running. Try again.' });
    expect(await codeOf(withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: 'x' }))).toBe('BUSY');
    expect(await w.d.store.getComponent('PW-1500')).toMatchObject({ claim: 'unconfirmed' });
    expect(await w.d.store.findLedger({ epic: 'PW-1500' })).toHaveLength(0);
  });

  it('reads the project again under the lock: a result that changed before the lock is STALE', async () => {
    const w = await proofWorld();
    const realLock = w.f.store.tryLockEpic.bind(w.f.store);
    w.f.store.tryLockEpic = async (epic, token, now) => {
      const c = (await w.f.store.getComponent(epic))!;
      await w.f.store.upsertComponent({ ...c, inputHash: 'h2' });
      return realLock(epic, token, now);
    };
    expect(await codeOf(confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' }))).toBe('STALE');
  });

  it('releases the lock after confirming and after a rejection', async () => {
    const w = await proofWorld();
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    expect(await w.d.store.tryLockEpic('PW-1500', 'after-confirm', T)).toBe(true);
    await w.d.store.unlockEpic('PW-1500', 'after-confirm');
    await codeOf(confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'old' }));
    await codeOf(withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: '' }));
    expect(await w.d.store.tryLockEpic('PW-1500', 'after-reject', T)).toBe(true);
  });

  it('an event that arrived while confirming asks for a new evaluation', async () => {
    const w = await proofWorld();
    const realAppend = w.f.store.appendLedger.bind(w.f.store);
    w.f.store.appendLedger = async (row, at) => { await w.f.store.markDirty('PW-1500'); return realAppend(row, at); };
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    expect(w.f.queue.messages).toEqual([{ msg: { t: 'evaluate', epic: 'PW-1500', reason: 'dirty' }, delaySeconds: 5, serialKey: 'PW-1500' }]);
  });
});

describe('every confirmation by a person is recorded (review #3)', () => {
  it('a re-confirm by another person leaves a new row and names that person', async () => {
    const w = await proofWorld();
    await confirmComponent(w.d, w.viewer(), { epic: 'PW-1500', inputHash: 'h1' });
    const ada = w.viewer({ person: ADA });
    await confirmComponent(w.d, ada, { epic: 'PW-1500', inputHash: 'h1' });
    const rows = await w.d.store.findLedger({ epic: 'PW-1500', kind: 'confirmation' });
    expect(rows.map((r) => r.author.key)).toEqual([w.viewer().person.key, ADA.key]);
    expect((await w.d.store.getComponent('PW-1500'))!.confirmedBy).toEqual(ADA);
  });

  it('a withdrawal by another person with the same reason is recorded too', async () => {
    const w = await proofWorld();
    await withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: 'Customer funded' });
    await withdrawComponent(w.d, w.viewer({ person: ADA }), { epic: 'PW-1500', reason: 'Customer funded' });
    expect(await w.d.store.findLedger({ epic: 'PW-1500', kind: 'confirmation' })).toHaveLength(2);
  });

  it('the same person withdrawing twice with the same reason leaves one row', async () => {
    const w = await proofWorld();
    await withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: 'Customer funded' });
    await withdrawComponent(w.d, w.viewer(), { epic: 'PW-1500', reason: 'Customer funded' });
    expect(await w.d.store.findLedger({ epic: 'PW-1500', kind: 'confirmation' })).toHaveLength(1);
  });
});
