import { describe, expect, it } from 'vitest';
import type { LedgerView, SectionGView } from '../../src/core/types';
import { componentStatus, roleLabel } from '../../src/frontend/shared/labels';
import { PROBLEM_LINE, canWithdraw, componentAction, confirmButton, confirmDefaults, pageHeadline, reviewState, showModeSwitch } from '../../src/frontend/shared/pageLogic';

type Row = LedgerView['components'][number];
const row = (patch: Partial<Row>): Row => ({
  epic: 'PW-1388', name: 'ETA prediction under sparse GPS', type49d: 'All Others', software49e: null,
  verdict: 'proof_on_file', state: 'idle', inputHash: 'h1', records: 21,
  openQuestions: 0, waitingFor: null, claim: 'unconfirmed', confirmedLabel: null, canConfirm: true, needsReconfirm: false,
  routineQuote: null, infoSought: '', ...patch,
});
const ledger = (patch: Partial<LedgerView>): LedgerView => ({
  setup: 'ready', mode: 'sample', hasSample: true, hasReal: false, isAdmin: false, fiscalYear: 2026, entityName: 'Parcelwise Inc.',
  components: [], latest: [], chain: { ok: true, rows: 0, brokenEpic: null }, ...patch,
});
const planner = row({ epic: 'PW-1500', name: 'Planner speed for 10k-stop days', verdict: 'needs_answer', openQuestions: 1, waitingFor: 'Ben Okoro', canConfirm: false });

function sectionG(canSeeAmounts: boolean): SectionGView {
  const money = (c: number | null) => (canSeeAmounts ? c : null);
  return {
    canSeeAmounts, canFreeze: canSeeAmounts, freezeNote: null, freezeSha: 'f', frozen: null, pending: [],
    table: {
      fiscalYear: 2026, mode: 'sample', aggregate: null, reportedPct: 100, notClaimed: [], missingRates: [],
      backedCents: money(43190000), waitingCents: money(16810000),
      total: { hours: 4100, researchCents: null, supervisionCents: null, supportCents: null, totalCents: money(60000000) },
      rows: [{ epic: 'PW-1500', name: 'Planner speed for 10k-stop days', type49d: 'All Others', software49e: 'Non-IUS', infoSought: '',
        cumulativePct: 28, state: 'needs_answer', claim: 'unconfirmed', records: 8,
        hours: 1150, researchCents: null, supervisionCents: null, supportCents: null, totalCents: money(16810000) }],
    },
  };
}

describe('pageHeadline: what is missing comes before the numbers', () => {
  it('names the project that waits for an answer, who it waits for, and what money waits on it', () => {
    const h = pageHeadline(ledger({ components: [row({}), planner] }), sectionG(true));
    expect(h.appearance).toBe('warning');
    expect(h.title).toBe('1 project needs an answer');
    expect(h.lines).toEqual([
      'PW-1500 Planner speed for 10k-stop days: waiting for Ben Okoro.',
      '$168,100 in recorded wages waits on this answer.',
      PROBLEM_LINE,
    ]);
  });

  it('adds the hours of a waiting project inside the aggregate row', () => {
    const g = { ...sectionG(false), pending: [{ epic: 'PW-1730', name: 'Route replay', kind: 'needs_answer' as const, why: 'Waiting for an answer', hours: 120, totalCents: null }] };
    const h = pageHeadline(ledger({ components: [planner, { ...planner, epic: 'PW-1730', name: 'Route replay', waitingFor: null }] }), g);
    expect(h.lines[2]).toBe('1,270 hours of recorded work wait on these answers.');
  });

  it('uses hours instead of dollars for people who cannot see amounts', () => {
    const h = pageHeadline(ledger({ components: [planner] }), sectionG(false));
    expect(h.lines[1]).toBe('1,150 hours of recorded work wait on this answer.');
  });

  it('works before the Section G arrives', () => {
    const h = pageHeadline(ledger({ components: [planner, { ...planner, epic: 'PW-1611', name: 'Multi-depot', waitingFor: null, openQuestions: 2 }] }), null);
    expect(h.title).toBe('2 projects need an answer');
    expect(h.lines).toEqual([
      'PW-1500 Planner speed for 10k-stop days: waiting for Ben Okoro.',
      'PW-1611 Multi-depot: 2 open questions.',
      PROBLEM_LINE,
    ]);
  });

  it('never invents an open question: with none open, the answer is being checked again', () => {
    const rechecking = { ...planner, waitingFor: null, openQuestions: 0 };
    const h = pageHeadline(ledger({ components: [rechecking] }), null);
    expect(h.lines[0]).toBe('PW-1500 Planner speed for 10k-stop days: an answer is being checked again.');
    expect(h.lines.join(' ')).not.toMatch(/1 open question/);
  });

  it('counts the real questions when it says what money waits on them', () => {
    const two = { ...planner, waitingFor: null, openQuestions: 2 };
    expect(pageHeadline(ledger({ components: [two] }), sectionG(true)).lines[1]).toBe('$168,100 in recorded wages waits on these answers.');
    const none = { ...planner, waitingFor: null, openQuestions: 0 };
    expect(pageHeadline(ledger({ components: [none] }), sectionG(true)).lines[1]).toBe('$168,100 in recorded wages waits on this project.');
  });

  it('says plainly when nothing is waiting', () => {
    const h = pageHeadline(ledger({ components: [row({}), row({ epic: 'PW-1420', verdict: 'routine' })] }), sectionG(true));
    expect(h.appearance).toBe('success');
    expect(h.title).toBe('No project is waiting on an answer');
    expect(h.lines).toEqual(['1 with proof on file, 1 routine: not claimed.']);
  });

  it('asks to review projects that changed after they were confirmed', () => {
    const h = pageHeadline(ledger({ components: [row({ claim: 'confirmed', needsReconfirm: true })] }), null);
    expect(h.lines).toContain('1 confirmed project changed after it was confirmed. Review it and confirm again.');
  });

  it('starts an empty install with the problem and the next step', () => {
    expect(pageHeadline(ledger({ setup: 'empty', isAdmin: true, hasSample: false }), null)).toEqual({
      appearance: 'information', title: 'Nothing tracked yet',
      lines: [PROBLEM_LINE, 'Load sample data below to see it work, or activate projects in the app settings.'],
    });
    expect(pageHeadline(ledger({ setup: 'empty', isAdmin: false, hasSample: false }), null).lines[1])
      .toBe('Ask a Jira admin to load sample data or activate projects.');
  });

  it('leaves withdrawn projects out of what is missing', () => {
    const h = pageHeadline(ledger({ components: [{ ...planner, claim: 'withdrawn' }] }), null);
    expect(h.title).toBe('No project is waiting on an answer');
  });
});

describe('componentAction', () => {
  it('offers Confirm for proof the viewer can confirm', () => {
    expect(componentAction(row({}))).toEqual({ kind: 'review', label: 'Confirm' });
  });

  it('offers Confirm again when the proof changed after confirming', () => {
    expect(componentAction(row({ claim: 'confirmed', needsReconfirm: true, confirmedLabel: 'Confirmed, Oct 2' }))).toEqual({ kind: 'review', label: 'Confirm again' });
  });

  it('shows who confirmed and lets them review it', () => {
    expect(componentAction(row({ claim: 'confirmed', confirmedLabel: 'Confirmed, Oct 2' }))).toEqual({ kind: 'review', label: 'Confirmed, Oct 2' });
  });

  it('says who an open question waits for', () => {
    expect(componentAction(planner)).toEqual({ kind: 'text', text: 'Waiting for Ben Okoro' });
    expect(componentAction({ ...planner, waitingFor: null })).toEqual({ kind: 'text', text: 'Waiting for an answer' });
  });

  it('quotes why a routine project is not claimed', () => {
    expect(componentAction(row({ verdict: 'routine', routineQuote: 'followed their React quickstart' })))
      .toEqual({ kind: 'quote', text: 'followed their React quickstart' });
  });

  it('shows withdrawn projects and proof the viewer cannot confirm as text', () => {
    expect(componentAction(row({ claim: 'withdrawn' }))).toEqual({ kind: 'text', text: 'Withdrawn' });
    expect(componentAction(row({ canConfirm: false }))).toEqual({ kind: 'text', text: 'Not confirmed yet' });
    expect(componentAction(row({ verdict: null }))).toEqual({ kind: 'text', text: '—' });
  });
});

describe('showModeSwitch', () => {
  it('appears only when there is sample data and real data', () => {
    expect(showModeSwitch(ledger({ hasSample: true, hasReal: true }))).toBe(true);
    expect(showModeSwitch(ledger({ hasSample: true, hasReal: false }))).toBe(false);
  });
});

describe('labels', () => {
  it('lets the work in progress win over the stored verdict', () => {
    expect(componentStatus('evaluating', 'proof_on_file')).toEqual({ text: 'Evaluating…', appearance: 'inprogress' });
    expect(componentStatus('error', 'proof_on_file').text).toBe('Could not evaluate');
    expect(componentStatus('idle', 'routine').text).toBe('Routine: not claimed');
    expect(componentStatus('idle', null).text).toBe('Not evaluated');
  });

  it('names the role of each ticket', () => {
    expect(roleLabel('research')).toBe('Research');
    expect(roleLabel('support')).toBe('Support');
    expect(roleLabel('excluded')).toBe('Excluded');
  });
});

describe('the review form', () => {
  it('offers Confirm only for proof that is not confirmed, or changed since it was', () => {
    expect(confirmButton(row({}))).toBe('Confirm');
    expect(confirmButton(row({ claim: 'confirmed', needsReconfirm: true }))).toBe('Confirm again');
    expect(confirmButton(row({ claim: 'confirmed' }))).toBeNull();
    expect(confirmButton(row({ canConfirm: false }))).toBeNull();
    expect(confirmButton(row({ verdict: 'needs_answer' }))).toBeNull();
    expect(confirmButton(row({ inputHash: null }))).toBeNull();
    expect(confirmButton(row({ claim: 'withdrawn' }))).toBe('Confirm');
  });

  it('lets the viewer take a project out of the claim unless it is already out', () => {
    expect(canWithdraw(row({}))).toBe(true);
    expect(canWithdraw(row({ claim: 'confirmed' }))).toBe(true);
    expect(canWithdraw(row({ claim: 'withdrawn' }))).toBe(false);
    expect(canWithdraw(row({ canConfirm: false }))).toBe(false);
  });
});

describe('confirmDefaults', () => {
  it('starts the form from the name and types stored for the project', () => {
    expect(confirmDefaults(row({ name: 'ETA under sparse GPS', type49d: 'Process', software49e: 'Non-IUS' })))
      .toEqual({ name: 'ETA under sparse GPS', type49d: 'Process', software49e: 'Non-IUS' });
    expect(confirmDefaults(row({}))).toEqual({ name: 'ETA prediction under sparse GPS', type49d: 'All Others', software49e: null });
  });
});

describe('reviewState: the confirm window reads the project from the latest view', () => {
  const eta = row({});

  it('shows the project as the latest view has it', () => {
    const newer = ledger({ components: [{ ...eta, name: 'ETA under sparse GPS', inputHash: 'h2' }] });
    const s = reviewState(newer, 'PW-1388', 'Confirm')!;
    expect(s.row.name).toBe('ETA under sparse GPS');
    expect(s.row.inputHash).toBe('h2');
    expect(s.confirm).toEqual({ label: 'Confirm', disabled: false });
    expect(s.note).toBeNull();
  });

  it('disables Confirm when a newer view says this person can no longer confirm', () => {
    const s = reviewState(ledger({ components: [{ ...eta, canConfirm: false }] }), 'PW-1388', 'Confirm')!;
    expect(s.confirm).toEqual({ label: 'Confirm', disabled: true });
    expect(s.withdrawable).toBe(false);
    expect(s.note).toBe('This project changed after you opened it. It cannot be confirmed now.');
  });

  it('disables Confirm when the project needs an answer again', () => {
    const s = reviewState(ledger({ components: [{ ...eta, verdict: 'needs_answer' }] }), 'PW-1388', 'Confirm')!;
    expect(s.confirm.disabled).toBe(true);
  });

  it('offers Confirm again when the latest view asks for it', () => {
    const s = reviewState(ledger({ components: [{ ...eta, claim: 'confirmed', needsReconfirm: true }] }), 'PW-1388', null)!;
    expect(s.confirm).toEqual({ label: 'Confirm again', disabled: false });
  });

  it('shows no Confirm button when there was none and there is none', () => {
    const s = reviewState(ledger({ components: [{ ...eta, claim: 'confirmed' }] }), 'PW-1388', null)!;
    expect(s.confirm).toEqual({ label: null, disabled: true });
    expect(s.note).toBeNull();
  });

  it('closes the window when the project is no longer in the view', () => {
    expect(reviewState(ledger({ components: [] }), 'PW-1388', 'Confirm')).toBeNull();
  });
});
