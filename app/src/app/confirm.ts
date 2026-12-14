// Confirm or withdraw a project. Done by someone who can see that Jira project, and recorded in the ledger under their name.
// Both take the epic's lock, like the evaluation does: that way neither overwrites the other when saving the project.
import type { Component, Viewer } from '../core/types';
import { AppError, MSG, canSeeProject, forbidden } from './access';
import type { AppDeps } from './wiring';

const TYPES_49D: readonly Component['type49d'][] = ['Product', 'Process', 'All Others'];
const SOFTWARE_49E: readonly NonNullable<Component['software49e']>[] = ['IUS', 'DFS', 'Non-IUS', 'Excepted from IUS treatment'];
const MAX_NAME = 200;
const MAX_REASON = 500;

const bad = (message: string): AppError => new AppError('BAD_INPUT', message);

/** The project, if it exists and the viewer can see its Jira project. Otherwise FORBIDDEN: it does not say whether it exists */
async function visibleComponent(d: AppDeps, v: Viewer, epic: unknown): Promise<Component> {
  const c = typeof epic === 'string' ? await d.store.getComponent(epic) : null;
  if (!c || !canSeeProject(v, c.projectKey)) throw forbidden();
  return c;
}

/**
 * Runs `work` with the epic's lock and the project read again under the lock.
 * If an evaluation holds it: BUSY. On release, if an event arrived meanwhile (dirty), requests another evaluation.
 */
async function underLock<T>(d: AppDeps, v: Viewer, epic: string, work: (c: Component, now: string) => Promise<T>): Promise<T> {
  await visibleComponent(d, v, epic);
  const token = `ui:${d.clock.newId()}`;
  if (!(await d.store.tryLockEpic(epic, token, d.clock.now()))) throw new AppError('BUSY', MSG.busy);
  try {
    return await work(await visibleComponent(d, v, epic), d.clock.now());
  } finally {
    const { dirty } = await d.store.unlockEpic(epic, token);
    if (dirty) await d.core.requestEvaluation(d, epic, 'dirty', 5);
  }
}

/**
 * Writes the confirmation row, unless the epic's last one is already this same one: the same person, the same text and the
 * same operation on the same fingerprint. That only happens if an earlier attempt saved the row and stopped before saving
 * the project (every confirmation change leaves its row), so retrying finishes that attempt without repeating it
 */
async function appendOnce(d: AppDeps, c: Component, v: Viewer, op: string, text: string, now: string): Promise<void> {
  const last = (await d.store.findLedger({ epic: c.epic, kind: 'confirmation', limit: 1 }))[0];
  if (last && last.author.key === v.person.key && last.text === text && last.sourceId.startsWith(`${op}:`)) return;
  await d.store.appendLedger({
    epic: c.epic, issue: c.epic, kind: 'confirmation', text, author: v.person, jiraDate: null,
    sourceId: `${op}:${now}:${d.clock.newId()}`, supersedes: null,
  }, now);
}

/** The 49(f) draft: only quoted sentences, joined with a space */
export function infoSoughtDraft(c: Component): string {
  return c.latest?.infoSought.map((q) => q.text).join(' ') ?? '';
}

export async function confirmComponent(
  d: AppDeps, v: Viewer,
  a: { epic: string; inputHash: string; name?: string; type49d?: Component['type49d']; software49e?: Component['software49e'] },
): Promise<{ ok: true }> {
  return underLock(d, v, a.epic, async (c, now) => {
    if (c.verdict !== 'proof_on_file') throw new AppError('NOT_CONFIRMABLE', MSG.notConfirmable);
    if (c.inputHash === null || a.inputHash !== c.inputHash) throw new AppError('STALE', MSG.stale);

    let name = c.name;
    if (a.name !== undefined) {
      if (typeof a.name !== 'string' || !a.name.trim() || a.name.trim().length > MAX_NAME) throw bad(`Give the project a name of up to ${MAX_NAME} characters.`);
      name = a.name.trim();
    }
    const type49d = a.type49d ?? c.type49d;
    if (!TYPES_49D.includes(type49d)) throw bad('Pick Product, Process or All Others.');
    const software49e = a.software49e === undefined ? c.software49e : a.software49e;
    if (software49e !== null && !SOFTWARE_49E.includes(software49e)) throw bad('Pick a software type from the list.');

    // A double click by the same person leaves one row; another person confirming again is recorded
    const same = c.claim === 'confirmed' && c.confirmedInputHash === c.inputHash && c.confirmedBy?.key === v.person.key
      && c.name === name && c.type49d === type49d && c.software49e === software49e;
    if (same) return { ok: true as const };

    const draft = infoSoughtDraft(c);
    const kind = [type49d, software49e].filter(Boolean).join(', ');
    // First the ledger row, then the project
    await appendOnce(d, c, v, `confirm:${c.inputHash}`, `Confirmed "${name}" (${kind}). Information sought: ${draft || '(none yet)'}`, now);
    await d.store.upsertComponent({
      ...c, name, type49d, software49e, claim: 'confirmed', withdrawnReason: null,
      confirmedBy: v.person, confirmedAt: now, confirmedInputHash: c.inputHash, infoSoughtApproved: draft,
    });
    return { ok: true as const };
  });
}

export async function withdrawComponent(d: AppDeps, v: Viewer, a: { epic: string; reason: string }): Promise<{ ok: true }> {
  const reason = typeof a.reason === 'string' ? a.reason.trim() : '';
  return underLock(d, v, a.epic, async (c, now) => {
    if (!reason || reason.length > MAX_REASON) throw bad(`Say why, in up to ${MAX_REASON} characters.`);
    // The same person withdrawing twice with the same reason leaves one row; another person is recorded
    if (c.claim === 'withdrawn' && c.withdrawnReason === reason) {
      const last = (await d.store.findLedger({ epic: c.epic, kind: 'confirmation' })).at(-1);
      if (last?.author.key === v.person.key) return { ok: true as const };
    }
    await appendOnce(d, c, v, `withdraw:${c.inputHash ?? 'none'}`, `Withdrawn from the claim: ${reason}`, now);
    await d.store.upsertComponent({
      ...c, claim: 'withdrawn', withdrawnReason: reason,
      confirmedBy: null, confirmedAt: null, confirmedInputHash: null, infoSoughtApproved: null,
    });
    return { ok: true as const };
  });
}
