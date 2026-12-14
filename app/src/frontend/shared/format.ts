// Formatting of figures, dates and hashes on screen. No Forge dependencies: tested in Vitest.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DASH = '—';

/** Cents to whole dollars: 43190000 → '$431,900'. null → '—' (amount hidden or no rate). */
export function formatMoney(cents: number | null): string {
  if (cents === null) return DASH;
  const dollars = Math.round(cents / 100);
  return `${dollars < 0 ? '-' : ''}$${Math.abs(dollars).toLocaleString('en-US')}`;
}

/** One decimal; 100 has no decimals, as in the mockup. */
export function formatPct(pct: number | null): string {
  if (pct === null) return DASH;
  if (pct === 100) return '100%';
  return `${pct.toFixed(1)}%`;
}

/** The first 8 and the last 4 characters of a hash. */
export function shortHash(hash: string): string {
  if (hash.length <= 12) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-4)}`;
}

/** ISO date to 'May 15, 2026', with the day in UTC: the same instant reads the same in any time zone. */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** Ledger row number: 142 → '#0142'. */
export function entryNumber(id: number): string {
  return `#${String(id).padStart(4, '0')}`;
}

/** Hours with at most one decimal: '1 hour', '12.3 hours', '5,123 hours'. */
export function formatHours(hours: number): string {
  const text = hours.toLocaleString('en-US', { maximumFractionDigits: 1 });
  return `${text} ${hours === 1 ? 'hour' : 'hours'}`;
}
