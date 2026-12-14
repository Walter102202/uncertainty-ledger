// The Section G tab as text: top figures, Form 6765 columns and the bottom lines.
import type { SectionGRow, SectionGTable, SectionGView } from '../../core/types';
import { formatDate, formatHours, formatMoney, formatPct, shortHash } from './format';
import type { Status } from './labels';

export const AMOUNTS_HIDDEN = 'Amounts are visible to Jira admins and the finance team.';
export const EIGHTY = 80;

export interface Kpi { value: string; label: string; tone: 'neutral' | 'waiting' | 'done' }

/** The projects waiting for an answer: the table rows and the pending ones left inside the aggregated row. */
export function waitingProjects(v: SectionGView): { epic: string; hours: number }[] {
  const listed = new Set(v.table.rows.map((r) => r.epic));
  return [
    ...v.table.rows.filter((r) => r.state === 'needs_answer').map((r) => ({ epic: r.epic, hours: r.hours })),
    ...v.pending.filter((p) => p.kind === 'needs_answer' && !listed.has(p.epic)).map((p) => ({ epic: p.epic, hours: p.hours })),
  ];
}

function waitingLabel(v: SectionGView): string {
  const waiting = waitingProjects(v);
  if (waiting.length === 0) return 'waiting on answers';
  if (waiting.length === 1) return `waiting on an answer in ${waiting[0]!.epic}`;
  return `waiting on answers in ${waiting.length} projects`;
}

export function kpis(v: SectionGView): Kpi[] {
  const t = v.table;
  const fy = `FY${t.fiscalYear}`;
  const components = t.rows.length + (t.aggregate?.count ?? 0);
  const what = v.canSeeAmounts ? 'recorded wages' : 'recorded work';
  const pct: Kpi = { value: formatPct(t.reportedPct), label: `of ${what} reported by component (${t.rows.length} of ${components}). The IRS asks for at least ${EIGHTY}%.`, tone: 'neutral' };

  if (v.canSeeAmounts) {
    const waiting = t.waitingCents ?? 0;
    return [
      { value: formatMoney(t.total.totalCents), label: `Recorded wages, ${fy}`, tone: 'neutral' },
      pct,
      { value: formatMoney(t.backedCents), label: `of ${formatMoney(t.total.totalCents)} backed by dated proof`, tone: 'neutral' },
      { value: formatMoney(waiting), label: waitingLabel(v), tone: waiting > 0 ? 'waiting' : 'done' },
    ];
  }
  const waitingHours = waitingProjects(v).reduce((s, p) => s + p.hours, 0);
  return [
    { value: formatHours(t.total.hours), label: `Recorded work, ${fy}`, tone: 'neutral' },
    pct,
    { value: formatHours(waitingHours), label: waitingLabel(v), tone: waitingHours > 0 ? 'waiting' : 'done' },
  ];
}

/** Limit of listed Form 6765 rows (the same as in buildSectionG). */
export const MAX_LISTED = 50;

/** The row where the running total, unrounded, reaches 80% or more; -1 if none.
 *  cumulativePct is rounded to one decimal (79.96 shows as 80.0), so it does not work for the mark. */
export function cutIndex(t: SectionGTable): number {
  if (t.rows.length === 0 || t.reportedPct === null) return -1;
  const total = t.total.totalCents;
  if (total !== null && total > 0 && t.rows.every((r) => r.totalCents !== null)) {
    let listed = 0;
    for (let i = 0; i < t.rows.length; i++) {
      listed += t.rows[i]!.totalCents!;
      if (listed * 5 >= total * 4) return i;
    }
    return -1;
  }
  // With no amounts visible: buildSectionG stops listing right at the row that crosses 80%, so it is the last one,
  // unless the list was cut by the row limit. Then only a running total above 80.0 ensures the crossing.
  if (t.rows.length < MAX_LISTED) return t.rows.length - 1;
  return t.reportedPct > EIGHTY ? t.rows.length - 1 : -1;
}

export interface Column { key: string; label: string; numeric: boolean }

export function tableHead(canSeeAmounts: boolean): Column[] {
  const text = (key: string, label: string): Column => ({ key, label, numeric: false });
  const num = (key: string, label: string): Column => ({ key, label, numeric: true });
  const money = canSeeAmounts
    ? [num('c50', '50 Direct research'), num('c51', '51 Supervision'), num('c52', '52 Support'), num('c53', '53 Total wages')]
    : [num('hours', 'Hours')];
  return [text('c49c', '49(c) Business component'), text('c49d', '49(d) Type'), text('c49e', '49(e) Software'), ...money,
    num('cum', 'Cumulative'), text('proof', 'Proof')];
}

/** The cells of a row, without the Proof one (that one is a Lozenge: `rowProof`). */
export function rowCells(r: SectionGRow, canSeeAmounts: boolean, isCut: boolean): string[] {
  const money = canSeeAmounts
    ? [formatMoney(r.researchCents), formatMoney(r.supervisionCents), formatMoney(r.supportCents), formatMoney(r.totalCents)]
    : [formatHours(r.hours)];
  const cum = `${formatPct(r.cumulativePct)}${isCut ? ` · crosses ${EIGHTY}%` : ''}`;
  return [`${r.epic} ${r.name}`, r.type49d, r.software49e ?? '—', ...money, cum];
}

export function rowProof(r: SectionGRow): Status {
  if (r.state === 'needs_answer') return { text: 'Needs an answer', appearance: 'moved' };
  return { text: `${r.records} ${r.records === 1 ? 'record' : 'records'}`, appearance: 'success' };
}

export function pendingLine(p: SectionGView['pending'][number], canSeeAmounts: boolean): string {
  const amount = canSeeAmounts && p.totalCents !== null ? ` ${formatMoney(p.totalCents)}` : '';
  return `${p.epic} ${p.name}: ${p.why.replace(/\.$/, '')}.${amount}`;
}

export function notClaimedLine(n: SectionGView['table']['notClaimed'][number]): string {
  return `${n.epic} ${n.name}, ${formatHours(n.hours)}. ${n.reason}`;
}

export function missingRatesLine(names: string[]): string | null {
  if (names.length === 0) return null;
  return `No hourly cost yet for ${names.join(', ')}. Their hours count, but not their wages. A Jira admin adds rates in the app settings.`;
}

export function freezeLabel(fiscalYear: number): string {
  return `Freeze FY${fiscalYear}`;
}

export function frozenLine(f: NonNullable<SectionGView['frozen']>): string {
  return `Frozen ${formatDate(f.at)} by ${f.by}. sha256 ${shortHash(f.sha256)}`;
}
