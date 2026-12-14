import { contentHash } from '../ledger/chain';
import type { HoursRow, Money, SectionGInput, SectionGRow, SectionGTable } from '../types';

const SECONDS_PER_HOUR = 3600;
const MAX_ROWS = 50;

const emptyWages = () => ({ researchCents: 0, supervisionCents: 0, supportCents: 0, totalCents: 0 });
type Wages = ReturnType<typeof emptyWages>;
type Counted = { seconds: number; wages: Wages };
type CountedRow = Omit<SectionGRow, keyof Money | 'cumulativePct'> & Counted;

function sum(rows: Counted[]): Counted {
  const wages = emptyWages();
  let seconds = 0;
  for (const row of rows) {
    seconds += row.seconds;
    wages.researchCents += row.wages.researchCents;
    wages.supervisionCents += row.wages.supervisionCents;
    wages.supportCents += row.wages.supportCents;
    wages.totalCents += row.wages.totalCents;
  }
  return { seconds, wages };
}

function money({ seconds, wages }: Counted, hasWages: boolean): Money {
  return {
    hours: seconds / SECONDS_PER_HOUR,
    researchCents: hasWages ? wages.researchCents : null,
    supervisionCents: hasWages ? wages.supervisionCents : null,
    supportCents: hasWages ? wages.supportCents : null,
    totalCents: hasWages ? wages.totalCents : null,
  };
}

const keyOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export function buildSectionG(i: SectionGInput): SectionGTable {
  const byEpic = new Map<string, HoursRow[]>();
  for (const log of i.hours) {
    if (log.seconds <= 0 || new Date(log.started).getUTCFullYear() !== i.fiscalYear) continue;
    const logs = byEpic.get(log.epic) ?? [];
    logs.push(log);
    byEpic.set(log.epic, logs);
  }

  const rates = new Map(i.rates.map(rate => [rate.person, rate]));
  const missingRates = new Set<string>();
  const notClaimed: SectionGTable['notClaimed'] = [];
  const eligible: CountedRow[] = [];
  let hasWages = false;

  for (const c of i.components) {
    if (c.isSample !== (i.mode === 'sample')) continue;
    const roles = new Map(c.latest?.issues.map(({ key, role }) => [key, role]));
    const peopleByTicket = new Map<string, { seconds: number; person: HoursRow['person']; role: 'research' | 'support' }>();
    let yearSeconds = 0;
    let seconds = 0;
    for (const log of byEpic.get(c.epic) ?? []) {
      yearSeconds += log.seconds;
      // Decision: worklogs on the epic itself never count in columns 50–52.
      if (log.issue === c.epic) continue;
      const role = roles.get(log.issue);
      if (role !== 'research' && role !== 'support') continue;
      seconds += log.seconds;
      const key = JSON.stringify([log.issue, log.person.key]);
      const group = peopleByTicket.get(key);
      if (group) group.seconds += log.seconds;
      else peopleByTicket.set(key, { seconds: log.seconds, person: log.person, role });
    }

    const exclude = (reason: string) => notClaimed.push({
      epic: c.epic, name: c.name, hours: yearSeconds / SECONDS_PER_HOUR, reason,
    });
    if (c.verdict === null && yearSeconds > 0) {
      exclude('Not evaluated yet');
      continue;
    }
    if (c.claim === 'withdrawn') {
      exclude(c.withdrawnReason ?? 'Withdrawn');
      continue;
    }
    if (c.verdict === 'routine') {
      exclude(c.latest?.reason ?? 'Routine');
      continue;
    }
    if (c.verdict === null) continue;
    if (seconds === 0) {
      exclude(yearSeconds > 0 ? `Hours in FY${i.fiscalYear} are only on tickets that do not count`
        : `No hours logged in FY${i.fiscalYear}`);
      continue;
    }

    const wages = emptyWages();
    for (const group of peopleByTicket.values()) {
      const rate = rates.get(group.person.key);
      if (!rate) {
        missingRates.add(group.person.name);
        continue;
      }
      hasWages = true;
      const cents = Math.round(group.seconds * rate.hourlyCostCents / SECONDS_PER_HOUR);
      if (rate.rateClass === 'supervision') wages.supervisionCents += cents;
      else if (group.role === 'research') wages.researchCents += cents;
      else wages.supportCents += cents;
      wages.totalCents += cents;
    }
    eligible.push({
      epic: c.epic, name: c.name, type49d: c.type49d, software49e: c.software49e,
      infoSought: c.claim === 'confirmed' ? c.infoSoughtApproved ?? ''
        : c.latest?.infoSought.map(q => q.text).join(' ') ?? '',
      state: c.verdict === 'proof_on_file' ? 'proof' : 'needs_answer', claim: c.claim,
      records: i.records[c.epic] ?? 0, seconds, wages,
    });
  }

  eligible.sort((a, b) => (hasWages ? b.wages.totalCents - a.wages.totalCents : b.seconds - a.seconds)
    || keyOrder(a.epic, b.epic));

  const total = sum(eligible);
  const totalCents = total.wages.totalCents;
  const backed = eligible.reduce((cents, row) => cents + (row.state === 'proof' ? row.wages.totalCents : 0), 0);
  // Wage coverage only: this does not include expenses in columns 54–56.
  const pct = (listedCents: number) => totalCents > 0 ? Math.round(listedCents / totalCents * 1000) / 10 : null;
  const rows: SectionGRow[] = [];
  let listedCents = 0;

  for (const { seconds, wages, ...row } of eligible.slice(0, MAX_ROWS)) {
    listedCents += wages.totalCents;
    rows.push({ ...row, ...money({ seconds, wages }, hasWages), cumulativePct: pct(listedCents) });
    if (totalCents > 0 && listedCents * 5 >= totalCents * 4) break;
  }

  const rest = eligible.slice(rows.length);
  return {
    fiscalYear: i.fiscalYear, mode: i.mode, rows,
    aggregate: rest.length ? { ...money(sum(rest), hasWages), count: rest.length } : null,
    total: money(total, hasWages), reportedPct: pct(listedCents),
    backedCents: hasWages ? backed : null, waitingCents: hasWages ? totalCents - backed : null,
    notClaimed: notClaimed.sort((a, b) => keyOrder(a.epic, b.epic)), missingRates: [...missingRates].sort(keyOrder),
  };
}

export function tableSha(t: SectionGTable): string {
  return contentHash(JSON.stringify(t, (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => keyOrder(a, b)));
  }));
}
