// Each check must catch a broken store: if a mutant passes, the check is weak
// and will not be good enough to validate Forge SQL.
import { describe, expect, it } from 'vitest';
import { storeChecks } from '../../src/selftest/storeChecks';
import { FakeStore } from './store';
import { rowHash } from './ledgerHash';

type Mutant = { name: string; check: string; breakStore: (s: FakeStore) => void };

const mutants: Mutant[] = [
  {
    name: 'n counts over all epics', check: 'ledger_numbers_from_1_per_epic_and_chains_prev_hash',
    breakStore: (s) => { const o = s.appendLedger.bind(s); s.appendLedger = async (r, c) => { const row = await o(r, c); return { ...row, n: row.id }; }; },
  },
  {
    name: 'prevHash always GENESIS', check: 'ledger_numbers_from_1_per_epic_and_chains_prev_hash',
    breakStore: (s) => { const o = s.appendLedger.bind(s); s.appendLedger = async (r, c) => ({ ...(await o(r, c)), prevHash: '0'.repeat(64) }); },
  },
  {
    name: 'appendLedger reads n before a concurrent insert', check: 'ledger_concurrent_appends_get_distinct_n',
    breakStore: (s) => {
      const o = s.appendLedger.bind(s);
      s.appendLedger = async (r, c) => { const before = s.state.ledger.filter((x) => x.epic === r.epic).length; await Promise.resolve(); return { ...(await o(r, c)), n: before + 1 }; };
    },
  },
  {
    name: 'appendLedger without idempotency', check: 'ledger_repeated_row_returns_first_and_adds_nothing',
    breakStore: (s) => { const o = s.appendLedger.bind(s); let k = 0; s.appendLedger = (r, c) => o({ ...r, sourceId: `${r.sourceId}#${k++}` }, c); },
  },
  {
    name: 'rowHash leaves out the author name', check: 'ledger_rows_read_back_verify_with_chain',
    breakStore: (s) => {
      const o = s.appendLedger.bind(s);
      s.appendLedger = async (r, c) => {
        const row = await o(r, c);
        const stored = s.state.ledger.find((x) => x.id === row.id)!;
        stored.rowHash = rowHash(stored.prevHash, { ...stored, author: { key: stored.author.key, name: '' } });
        return { ...stored };
      };
    },
  },
  {
    name: 'findLedger gives n and supersedes back as text', check: 'ledger_rows_read_back_verify_with_chain',
    breakStore: (s) => { const o = s.findLedger.bind(s); s.findLedger = async (q) => (await o(q)).map((r) => ({ ...r, n: String(r.n) as unknown as number, supersedes: r.supersedes === null ? null : (String(r.supersedes) as unknown as number) })); },
  },
  {
    name: 'findLedger reformats capturedAt', check: 'ledger_rows_read_back_verify_with_chain',
    breakStore: (s) => { const o = s.findLedger.bind(s); s.findLedger = async (q) => (await o(q)).map((r) => ({ ...r, capturedAt: r.capturedAt.replace('.000Z', 'Z') })); },
  },
  {
    name: 'findLedger limit keeps the oldest rows', check: 'ledger_find_filters_and_keeps_capture_order',
    breakStore: (s) => { const o = s.findLedger.bind(s); s.findLedger = async (q) => { const all = await o({ ...q, limit: undefined }); return q.limit === undefined ? all : all.slice(0, q.limit); }; },
  },
  {
    name: 'tryLockEpic always true', check: 'lock_is_exclusive_until_16_minutes',
    breakStore: (s) => { s.tryLockEpic = async () => true; },
  },
  {
    name: 'lock never expires', check: 'lock_is_exclusive_until_16_minutes',
    breakStore: (s) => { const o = s.tryLockEpic.bind(s); s.tryLockEpic = async (e, t, now) => (s.state.locks.has(e) ? false : o(e, t, now)); },
  },
  {
    name: 'unlockEpic ignores the token', check: 'unlock_with_other_token_keeps_lock',
    breakStore: (s) => { const o = s.unlockEpic.bind(s); s.unlockEpic = (e) => o(e, s.state.locks.get(e)?.token ?? ''); },
  },
  {
    name: 'unlockEpic never reports dirty', check: 'unlock_reports_dirty_after_mark_dirty',
    breakStore: (s) => { const o = s.unlockEpic.bind(s); s.unlockEpic = async (e, t) => { await o(e, t); return { dirty: false }; }; },
  },
  {
    name: 'markQueued always true', check: 'mark_queued_is_false_while_a_request_is_pending',
    breakStore: (s) => { s.markQueued = async () => true; },
  },
  {
    name: 'tryLockEpic keeps the pending request', check: 'mark_queued_is_false_while_a_request_is_pending',
    breakStore: (s) => {
      const o = s.tryLockEpic.bind(s);
      s.tryLockEpic = async (e, t, now) => { const q = s.state.queuedAt.get(e); const r = await o(e, t, now); if (q !== undefined) s.state.queuedAt.set(e, q); return r; };
    },
  },
  {
    name: 'markQueued does not create the component', check: 'mark_queued_creates_the_component_in_queued',
    breakStore: (s) => { const o = s.markQueued.bind(s); s.markQueued = async (e, now) => { const had = s.state.components.has(e); const r = await o(e, now); if (!had) s.state.components.delete(e); return r; }; },
  },
  {
    name: 'markQueued creates the component in idle', check: 'mark_queued_creates_the_component_in_queued',
    breakStore: (s) => {
      const o = s.markQueued.bind(s);
      s.markQueued = async (e, now) => { const had = s.state.components.has(e); const r = await o(e, now); const c = s.state.components.get(e); if (!had && c) c.state = 'idle'; return r; };
    },
  },
  {
    name: 'markQueued resets an existing component', check: 'mark_queued_sets_only_the_state_to_queued',
    breakStore: (s) => { const o = s.markQueued.bind(s); s.markQueued = async (e, now) => { s.state.components.delete(e); return o(e, now); }; },
  },
  {
    name: 'markQueued does not set the state', check: 'mark_queued_sets_only_the_state_to_queued',
    breakStore: (s) => {
      const o = s.markQueued.bind(s);
      s.markQueued = async (e, now) => { const prev = s.state.components.get(e)?.state; const r = await o(e, now); const c = s.state.components.get(e); if (c && prev) c.state = prev; return r; };
    },
  },
  {
    name: 'markQueued overwrites evaluating', check: 'mark_queued_sets_only_the_state_to_queued',
    breakStore: (s) => { const o = s.markQueued.bind(s); s.markQueued = async (e, now) => { const r = await o(e, now); const c = s.state.components.get(e); if (r && c) c.state = 'queued'; return r; }; },
  },
  {
    name: 'markQueued sets the state even when it returns false', check: 'mark_queued_sets_only_the_state_to_queued',
    breakStore: (s) => { const o = s.markQueued.bind(s); s.markQueued = async (e, now) => { const r = await o(e, now); const c = s.state.components.get(e); if (!r && c && c.state !== 'evaluating') c.state = 'queued'; return r; }; },
  },
  {
    name: 'clearQueued only deletes the mark', check: 'clear_queued_puts_back_the_state_mark_queued_replaced',
    breakStore: (s) => { s.clearQueued = async (e) => { s.state.queuedAt.delete(e); }; },
  },
  {
    name: 'clearQueued puts back a state that is no longer queued', check: 'clear_queued_puts_back_the_state_mark_queued_replaced',
    breakStore: (s) => {
      const o = s.clearQueued.bind(s);
      s.clearQueued = async (e) => { const c = s.state.components.get(e); const prev = s.state.queuedPrev.get(e); await o(e); if (c && prev) c.state = prev; };
    },
  },
  {
    name: 'a second markQueued remembers queued as the previous state', check: 'clear_queued_puts_back_the_state_mark_queued_replaced',
    breakStore: (s) => {
      const o = s.markQueued.bind(s);
      s.markQueued = async (e, now) => { const st = s.state.components.get(e)?.state; const r = await o(e, now); if (r && st) s.state.queuedPrev.set(e, st); return r; };
    },
  },
  {
    name: 'tryLockEpic keeps the previous state', check: 'clear_queued_puts_back_the_state_mark_queued_replaced',
    breakStore: (s) => {
      const o = s.tryLockEpic.bind(s);
      s.tryLockEpic = async (e, t, now) => { const prev = s.state.queuedPrev.get(e); const r = await o(e, t, now); if (prev) s.state.queuedPrev.set(e, prev); return r; };
    },
  },
  {
    name: 'markQueued writes a stale copy that clears lastError', check: 'mark_queued_sets_only_the_state_to_queued',
    breakStore: (s) => { const o = s.markQueued.bind(s); s.markQueued = async (e, now) => { const r = await o(e, now); const c = s.state.components.get(e); if (r && c) c.lastError = null; return r; }; },
  },
  {
    name: 'stalled ignores locks', check: 'stalled_finds_pending_work_without_a_live_lock',
    breakStore: (s) => {
      const o = s.stalled.bind(s);
      s.stalled = async (now) => { const saved = new Map(s.state.locks); s.state.locks.clear(); const r = await o(now); for (const [k, v] of saved) s.state.locks.set(k, v); return r; };
    },
  },
  {
    name: 'stalled only looks at old requests', check: 'stalled_finds_pending_work_without_a_live_lock',
    breakStore: (s) => {
      const o = s.stalled.bind(s);
      s.stalled = async (now) => (await o(now)).filter((e) => s.state.queuedAt.has(e));
    },
  },
  {
    name: 'reserveUsage without caps', check: 'reserve_usage_caps_the_selftest_bucket_without_touching_eval',
    breakStore: (s) => { s.reserveUsage = async () => 'ok'; },
  },
  {
    name: 'selftest reservations counted as eval', check: 'reserve_usage_caps_the_selftest_bucket_without_touching_eval',
    breakStore: (s) => { const o = s.reserveUsage.bind(s); s.reserveUsage = async (d, b) => { if (b === 'selftest') await o(d, 'eval'); return o(d, b); }; },
  },
  {
    name: 'reserveOp always fresh', check: 'reserve_op_is_fresh_only_once',
    breakStore: (s) => { s.reserveOp = async () => ({ fresh: true }); },
  },
  {
    name: 'createJobOnce always creates', check: 'create_job_once_returns_the_same_id_for_the_same_key',
    breakStore: (s) => { const o = s.createJobOnce.bind(s); let k = 0; s.createJobOnce = (kind, key, data) => o(kind, `${key}#${k++}`, data); },
  },
  {
    name: 'createJobOnce keys by key only', check: 'create_job_once_returns_the_same_id_for_the_same_key',
    breakStore: (s) => { const o = s.createJobOnce.bind(s); s.createJobOnce = (_kind, key, data) => o('seed', key, data); },
  },
  {
    name: 'claimJobItem always true', check: 'claim_job_item_is_true_only_once',
    breakStore: (s) => { s.claimJobItem = async () => true; },
  },
  {
    name: 'listJobItems includes claimed items without result', check: 'claim_job_item_is_true_only_once',
    breakStore: (s) => {
      s.listJobItems = async (jobId) => [...s.state.jobItems].filter(([k]) => Number(k.split('|')[0]) === jobId)
        .map(([k, v]) => ({ item: Number(k.split('|')[1]), result: v.result })).sort((a, b) => a.item - b.item);
    },
  },
  {
    name: 'upsertLinks replaces the set', check: 'upsert_links_never_deletes',
    breakStore: (s) => {
      const o = s.upsertLinks.bind(s);
      s.upsertLinks = (epic, issue, items) => {
        s.state.links = s.state.links.filter((l) => l.epic !== epic || l.item.issue !== issue || items.some((i) => i.kind === l.item.kind && i.id === l.item.id));
        return o(epic, issue, items);
      };
    },
  },
  {
    name: 'getLinks ignores the epic', check: 'upsert_links_never_deletes',
    breakStore: (s) => { s.getLinks = async () => s.state.links.map((l) => structuredClone(l.item)); },
  },
  {
    name: 'a link is keyed without its epic', check: 'upsert_links_never_deletes',
    breakStore: (s) => {
      const o = s.upsertLinks.bind(s);
      s.upsertLinks = async (epic, issue, items) => {
        const known = items.filter((i) => s.state.links.some((l) => l.item.issue === issue && l.item.kind === i.kind && l.item.id === i.id));
        const added = await o(epic, issue, items);
        return added.filter((a) => !known.some((k) => k.kind === a.kind && k.id === a.id));
      };
    },
  },
  {
    name: 'replaceHours clears every epic', check: 'replace_hours_touches_only_that_epic',
    breakStore: (s) => { const o = s.replaceHours.bind(s); s.replaceHours = (e, rows) => { s.state.hours = []; return o(e, rows); }; },
  },
  {
    name: 'listHours ignores the mode', check: 'replace_hours_touches_only_that_epic',
    breakStore: (s) => { const o = s.listHours.bind(s); s.listHours = async (y) => [...(await o(y, 'real')), ...(await o(y, 'sample'))]; },
  },
  {
    name: 'upsertComponent drops the evaluation', check: 'components_round_trip_and_split_by_mode',
    breakStore: (s) => { const o = s.upsertComponent.bind(s); s.upsertComponent = (c) => o({ ...c, latest: null }); },
  },
  {
    name: 'updateQuestion does nothing', check: 'evaluations_and_questions_round_trip',
    breakStore: (s) => { s.updateQuestion = async () => {}; },
  },
  {
    name: 'frozenHeads keeps only the last table', check: 'frozen_tables_round_trip_and_keep_their_heads',
    breakStore: (s) => { s.frozenHeads = async () => { const f = s.state.frozen[s.state.frozen.length - 1]; return f ? Object.fromEntries(Object.entries(f.heads).map(([k, h]) => [k, [h]])) : {}; }; },
  },
  {
    name: 'latestFrozen gives the oldest table', check: 'frozen_tables_round_trip_and_keep_their_heads',
    breakStore: (s) => { s.latestFrozen = async (y, m) => s.state.frozen.find((f) => f.fiscalYear === y && f.mode === m) ?? null; },
  },
];

describe('storeChecks catch a broken store', () => {
  it('every check has at least one mutant', () => {
    const covered = new Set(mutants.map((m) => m.check));
    expect(storeChecks.map((c) => c.name).filter((n) => !covered.has(n))).toEqual([]);
  });

  for (const m of mutants) {
    it(`${m.check} fails when ${m.name}`, async () => {
      const check = storeChecks.find((c) => c.name === m.check);
      expect(check, `unknown check ${m.check}`).toBeDefined();
      const store = new FakeStore();
      m.breakStore(store);
      await expect(check!.run(store)).rejects.toThrow();
    });
  }
});
