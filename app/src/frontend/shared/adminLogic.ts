// App settings: rates, entity and fiscal year. Pure logic.
import type { AdminView, Rate, RateClass } from '../../core/types';

export const RATE_FORMAT_ERROR = 'Use a plain amount in dollars, like 95 or 95.50, without commas.';

/** '95.50' or '$95.50' → 9550 cents. Plain amounts only: digits and up to two decimals with a dot.
 *  Any other form ('95,50', '1,234.50') is null: what finance typed is never reinterpreted. */
export function parseDollars(input: string): number | null {
  const clean = input.trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean) * 100);
  return cents > 0 ? cents : null;
}

/** The error shown under the cost field; empty is not an error (the row is not saved). */
export function rateInputError(input: string): string | null {
  if (input.trim() === '') return null;
  return parseDollars(input) === null ? RATE_FORMAT_ERROR : null;
}

export function centsToInput(cents: number | null): string {
  if (cents === null) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/** The sample data people have their own rate; the screen does not change it. */
export function isSamplePerson(key: string): boolean {
  return key.startsWith('sample:');
}

export interface RateEdit { cost: string; rateClass: RateClass }

/** One rate per person with a cost; untouched rows keep the saved one. */
export function ratesToSave(people: AdminView['people'], edits: Record<string, RateEdit>): { rates: Rate[]; invalid: string[] } {
  const rates: Rate[] = [];
  const invalid: string[] = [];
  for (const { person, rate } of people) {
    if (isSamplePerson(person.key)) continue;
    const edit = edits[person.key];
    if (!edit) {
      if (rate) rates.push(rate);
      continue;
    }
    if (edit.cost.trim() === '') continue;
    const cents = parseDollars(edit.cost);
    if (cents === null) { invalid.push(person.name); continue; }
    rates.push({ person: person.key, name: person.name, hourlyCostCents: cents, rateClass: edit.rateClass });
  }
  return { rates, invalid };
}

export function einError(ein: string): string | null {
  if (ein.trim() === '' || /^\d{2}-?\d{7}$/.test(ein.trim())) return null;
  return 'An EIN has 9 digits, like 12-3456789.';
}

export function businessCodeError(code: string): string | null {
  if (code.trim() === '' || /^\d{6}$/.test(code.trim())) return null;
  return 'The business activity code has 6 digits.';
}

/** The fiscal year is the calendar year. */
export function fiscalYearOptions(now: Date): number[] {
  const y = now.getUTCFullYear();
  return [y - 1, y, y + 1];
}

export const RATE_CLASSES: { value: RateClass; label: string }[] = [
  { value: 'research', label: 'Research' },
  { value: 'supervision', label: 'Supervision' },
  { value: 'support', label: 'Support' },
];
