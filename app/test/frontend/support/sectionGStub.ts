// Stand-in for buildSectionG with the same signature, only for the UI tests.
// It follows the same rules as buildSectionG.
import type { Component, IssueRole, Money, SectionGInput, SectionGRow, SectionGTable } from '../../../src/core/types';

const MAX_ROWS = 50;
const round1 = (n: number) => Math.round(n * 10) / 10;

interface Acc { hours: number; research: number; supervision: number; support: number }
const zero = (): Acc => ({ hours: 0, research: 0, supervision: 0, support: 0 });

export function buildSectionGStub(i: SectionGInput): SectionGTable {
  const rates = new Map(i.rates.map((r) => [r.person, r]));
  const hasRates = i.rates.length > 0;
  const missing = new Set<string>();
  const comps = i.components.filter((c) => c.isSample === (i.mode === 'sample'));
  const notClaimed: SectionGTable['notClaimed'] = [];
  const listed: { c: Component; acc: Acc }[] = [];

  for (const c of comps) {
    if (c.verdict === 'routine' || c.claim === 'withdrawn') {
      const hours = sumHours(i, c.epic);
      notClaimed.push({ epic: c.epic, name: c.name, hours, reason: c.claim === 'withdrawn' ? (c.withdrawnReason ?? '') : (c.latest?.reason ?? '') });
      continue;
    }
    if (c.verdict !== 'proof_on_file' && c.verdict !== 'needs_answer') continue;
    const roles = new Map<string, IssueRole>((c.latest?.issues ?? []).map((x) => [x.key, x.role]));
    const perPersonIssue = new Map<string, { person: string; name: string; role: IssueRole; seconds: number }>();
    for (const h of i.hours) {
      if (h.epic !== c.epic || new Date(h.started).getUTCFullYear() !== i.fiscalYear) continue;
      const role = roles.get(h.issue) ?? 'excluded';
      if (role === 'excluded') continue;
      const k = `${h.person.key}|${h.issue}`;
      const cur = perPersonIssue.get(k) ?? { person: h.person.key, name: h.person.name, role, seconds: 0 };
      cur.seconds += h.seconds;
      perPersonIssue.set(k, cur);
    }
    if (perPersonIssue.size === 0) {
      notClaimed.push({ epic: c.epic, name: c.name, hours: 0, reason: `No hours logged in FY${i.fiscalYear}` });
      continue;
    }
    const acc = zero();
    for (const p of perPersonIssue.values()) {
      const hours = p.seconds / 3600;
      acc.hours += hours;
      const rate = rates.get(p.person);
      if (!rate) { missing.add(p.name); continue; }
      const cents = Math.round(hours * rate.hourlyCostCents);
      if (rate.rateClass === 'supervision') acc.supervision += cents;
      else if (p.role === 'research') acc.research += cents;
      else acc.support += cents;
    }
    listed.push({ c, acc });
  }

  const money = (a: Acc): Money => hasRates
    ? { hours: a.hours, researchCents: a.research, supervisionCents: a.supervision, supportCents: a.support, totalCents: a.research + a.supervision + a.support }
    : { hours: a.hours, researchCents: null, supervisionCents: null, supportCents: null, totalCents: null };
  const key = (a: Acc) => (hasRates ? a.research + a.supervision + a.support : a.hours);
  listed.sort((x, y) => key(y.acc) - key(x.acc) || x.c.epic.localeCompare(y.c.epic));

  const grand = listed.reduce((s, x) => s + key(x.acc), 0);
  const rows: SectionGRow[] = [];
  let cumulative = 0;
  let k = 0;
  for (; k < listed.length && rows.length < MAX_ROWS; k++) {
    const x = listed[k]!;
    cumulative += key(x.acc);
    const pct = grand > 0 ? round1((cumulative / grand) * 100) : null;
    rows.push({
      ...money(x.acc), epic: x.c.epic, name: x.c.name, type49d: x.c.type49d, software49e: x.c.software49e,
      infoSought: x.c.claim === 'confirmed' ? (x.c.infoSoughtApproved ?? '') : (x.c.latest?.infoSought ?? []).map((q) => q.text).join(' '),
      cumulativePct: pct, state: x.c.verdict === 'proof_on_file' ? 'proof' : 'needs_answer', claim: x.c.claim, records: i.records[x.c.epic] ?? 0,
    });
    if (pct !== null && pct >= 80) { k++; break; }
  }
  const rest = listed.slice(k);
  const sum = (xs: { acc: Acc }[]) => xs.reduce((a, x) => ({ hours: a.hours + x.acc.hours, research: a.research + x.acc.research,
    supervision: a.supervision + x.acc.supervision, support: a.support + x.acc.support }), zero());
  const backed = listed.filter((x) => x.c.verdict === 'proof_on_file');
  const waiting = listed.filter((x) => x.c.verdict === 'needs_answer');
  const cents = (xs: { acc: Acc }[]) => (hasRates ? money(sum(xs)).totalCents : null);

  return {
    fiscalYear: i.fiscalYear, mode: i.mode, rows,
    aggregate: rest.length > 0 ? { ...money(sum(rest)), count: rest.length } : null,
    total: money(sum(listed)),
    reportedPct: rows.length > 0 ? rows[rows.length - 1]!.cumulativePct : null,
    backedCents: cents(backed), waitingCents: cents(waiting),
    notClaimed, missingRates: [...missing].sort(),
  };
}

function sumHours(i: SectionGInput, epic: string): number {
  return i.hours.filter((h) => h.epic === epic && new Date(h.started).getUTCFullYear() === i.fiscalYear).reduce((s, h) => s + h.seconds / 3600, 0);
}
