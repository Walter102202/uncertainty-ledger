// The fixtures cover each state of each screen, and their figures agree with each other.
import { describe, expect, it } from 'vitest';
import type { PanelView } from '../../src/core/types';
import {
  ADMIN_VIEW, BREAKDOWN_PLANNER, LEDGER_VIEWS, PANEL_STATES, PANEL_VARIANTS, SECTION_G_INPUT, SEED_JOBS, SEED_PROJECTS, sectionGViews,
} from '../../src/frontend/fixtures/views';
import { buildSectionG } from '../../src/core/sectiong/table';
import { PARCELWISE } from '../../src/core/sample/parcelwise';

const ALL_STATES: PanelView['state'][] = ['no_epic', 'inactive_project', 'not_evaluated', 'queued', 'evaluating', 'ready', 'error', 'budget_day', 'budget_total', 'paused'];

describe('panel fixtures', () => {
  it('have one view for each state of PanelView', () => {
    expect(Object.keys(PANEL_STATES).sort()).toEqual([...ALL_STATES].sort());
    for (const s of ALL_STATES) expect(PANEL_STATES[s].state, s).toBe(s);
  });

  it('cover the three verdicts, the sample answer and a viewer who cannot comment', () => {
    const all = [...Object.values(PANEL_STATES), ...Object.values(PANEL_VARIANTS)];
    expect(new Set(all.filter((v) => v.state === 'ready').map((v) => v.verdict))).toEqual(new Set(['needs_answer', 'proof_on_file', 'routine']));
    expect(all.some((v) => v.isSample && v.sampleAnswer && v.questions.length > 0 && v.canAnswer)).toBe(true);
    expect(all.some((v) => v.questions.length > 0 && !v.canAnswer)).toBe(true);
    expect(all.some((v) => v.hoursHint !== null)).toBe(true);
    expect(all.some((v) => v.truncated)).toBe(true);
  });

  it('cover every kind of linked evidence', () => {
    const links = [...Object.values(PANEL_STATES), ...Object.values(PANEL_VARIANTS)].map((v) => v.links);
    expect(links).toContain('not_loaded');
    expect(links).toContain('unavailable');
    expect(links.some((l) => Array.isArray(l) && l.length === 0)).toBe(true);
    expect(links.some((l) => Array.isArray(l) && l.some((i) => i.state === 'DECLINED'))).toBe(true);
  });

  it('keep the previous result when the evaluation fails', () => {
    expect(PANEL_STATES.error.tests).toEqual(PANEL_STATES.ready.tests);
    expect(PANEL_STATES.error.verdict).toBe(PANEL_STATES.ready.verdict);
  });
});

// Every text of the sample data, to check that the 49(f) draft only uses quoted sentences.
const SAMPLE_TEXTS = PARCELWISE.epics.flatMap((e) => [e.summary, e.description,
  ...e.issues.flatMap((i) => [i.summary, i.description, ...i.comments.map((c) => c.body)])]);
const isQuoted = (text: string) => SAMPLE_TEXTS.some((t) => t.includes(text));

describe('49(f) drafts in the fixtures', () => {
  it('use only sentences quoted from the sample, never the reason of the evaluation', () => {
    const quotes = SECTION_G_INPUT.components.flatMap((c) => c.latest?.infoSought.map((q) => q.text) ?? []);
    expect(quotes.length).toBeGreaterThan(0);
    for (const q of quotes) expect(isQuoted(q), q).toBe(true);
    for (const c of SECTION_G_INPUT.components) {
      expect(c.infoSoughtApproved === null || c.infoSoughtApproved === (c.latest?.infoSought.map((q) => q.text).join(' ') ?? ''), c.epic).toBe(true);
    }
  });

  it('show on the ledger the same quoted sentences', () => {
    for (const c of LEDGER_VIEWS.sample.components) {
      const component = SECTION_G_INPUT.components.find((x) => x.epic === c.epic)!;
      expect(c.infoSought, c.epic).toBe(component.latest?.infoSought.map((q) => q.text).join(' ') ?? '');
    }
  });
});

describe('ledger fixtures', () => {
  it('cover an empty install for admins and for everyone else, sample data, both kinds of data and a broken chain', () => {
    expect(LEDGER_VIEWS.emptyAdmin).toMatchObject({ setup: 'empty', isAdmin: true });
    expect(LEDGER_VIEWS.emptyViewer).toMatchObject({ setup: 'empty', isAdmin: false });
    expect(LEDGER_VIEWS.sample).toMatchObject({ setup: 'ready', mode: 'sample', hasSample: true, hasReal: false });
    expect(LEDGER_VIEWS.both).toMatchObject({ setup: 'ready', mode: 'real', hasSample: true, hasReal: true });
    expect(LEDGER_VIEWS.chainBroken.chain.ok).toBe(false);
  });

  it('show every verdict, a confirmed project, one to confirm again and one being evaluated', () => {
    const c = LEDGER_VIEWS.sample.components;
    expect(new Set(c.map((x) => x.verdict))).toEqual(new Set(['proof_on_file', 'needs_answer', 'routine']));
    expect(c.some((x) => x.claim === 'confirmed' && !x.needsReconfirm)).toBe(true);
    expect(c.some((x) => x.needsReconfirm)).toBe(true);
    expect(c.some((x) => x.state === 'evaluating')).toBe(true);
  });

  it('match the projects of the Section G input', () => {
    const epics = LEDGER_VIEWS.sample.components.map((x) => x.epic).sort();
    expect(epics).toEqual(SECTION_G_INPUT.components.map((x) => x.epic).sort());
  });
});

describe('section G fixtures, built with the real buildSectionG', () => {
  const g = sectionGViews(buildSectionG);

  it('add up: backed plus waiting is the total', () => {
    const t = g.finance.table;
    expect((t.backedCents ?? 0) + (t.waitingCents ?? 0)).toBe(t.total.totalCents);
    expect(t.rows.length).toBeGreaterThan(1);
    expect(t.aggregate).not.toBeNull();
    expect(t.notClaimed.length).toBeGreaterThan(0);
    expect(t.missingRates.length).toBeGreaterThan(0);
  });

  it('hide every amount from people outside finance, and keep the hours', () => {
    const t = g.engineer.table;
    expect(g.engineer.canSeeAmounts).toBe(false);
    expect(g.engineer.canFreeze).toBe(false);
    expect(g.engineer.freezeNote).toBeTruthy();
    expect([t.total.totalCents, t.backedCents, t.waitingCents, ...t.rows.map((r) => r.totalCents), ...g.engineer.pending.map((p) => p.totalCents)]
      .every((x) => x === null)).toBe(true);
    expect(t.total.hours).toBe(g.finance.table.total.hours);
  });

  it('list what a freeze would leave out, and show a frozen table', () => {
    expect(g.finance.pending.some((p) => p.epic === 'PW-1500')).toBe(true);
    expect(g.frozen.frozen).not.toBeNull();
  });

  it('give each project left out its hours and amount, as buildSectionG counts that project alone', () => {
    for (const p of g.finance.pending) {
      const c = SECTION_G_INPUT.components.find((x) => x.epic === p.epic)!;
      const alone = buildSectionG({ ...SECTION_G_INPUT, components: [c] });
      const money = alone.rows[0] ?? alone.aggregate!;
      expect([p.hours, p.totalCents], p.epic).toEqual([money.hours, money.totalCents]);
      expect(p.kind).toBe(c.verdict === 'needs_answer' ? 'needs_answer' : 'unconfirmed');
      expect(['Waiting for an answer', 'Changed since confirmation', 'Not confirmed']).toContain(p.why);
    }
    expect(g.engineer.pending.map((p) => p.hours)).toEqual(g.finance.pending.map((p) => p.hours));
  });

  it('agree with the breakdown of the planner epic', () => {
    const row = g.finance.table.rows.find((r) => r.epic === BREAKDOWN_PLANNER.epic)!;
    const counted = BREAKDOWN_PLANNER.issues.filter((i) => i.role !== 'excluded');
    const sum = (k: 'hours' | 'researchCents' | 'supervisionCents' | 'supportCents' | 'totalCents') => counted.reduce((s, i) => s + (i[k] ?? 0), 0);
    expect(sum('hours')).toBe(row.hours);
    expect(sum('researchCents')).toBe(row.researchCents);
    expect(sum('supervisionCents')).toBe(row.supervisionCents);
    expect(sum('supportCents')).toBe(row.supportCents);
    expect(sum('totalCents')).toBe(row.totalCents);
  });
});

describe('admin and seed fixtures', () => {
  it('have people with a rate, without a rate, and from the sample', () => {
    expect(ADMIN_VIEW.people.some((p) => p.rate !== null && !p.person.key.startsWith('sample:'))).toBe(true);
    expect(ADMIN_VIEW.people.some((p) => p.rate === null)).toBe(true);
    expect(ADMIN_VIEW.people.some((p) => p.person.key.startsWith('sample:'))).toBe(true);
  });

  it('show each step of loading the sample, a failure, and a project without the Epic type', () => {
    expect(SEED_JOBS.map((j) => j.status)).toEqual(['queued', 'running', 'running', 'done', 'failed']);
    expect(SEED_PROJECTS.some((p) => !p.hasEpicType)).toBe(true);
  });
});
