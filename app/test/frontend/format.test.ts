import { describe, expect, it } from 'vitest';
import { entryNumber, formatDate, formatHours, formatMoney, formatPct, shortHash } from '../../src/frontend/shared/format';

describe('formatMoney', () => {
  it('shows whole dollars with thousands separators', () => {
    expect(formatMoney(43190000)).toBe('$431,900');
  });

  it('shows a dash when the amount is hidden or missing', () => {
    expect(formatMoney(null)).toBe('—');
  });

  it('rounds cents to the nearest dollar', () => {
    expect(formatMoney(12350)).toBe('$124');
    expect(formatMoney(0)).toBe('$0');
  });
});

describe('formatPct', () => {
  it('shows one decimal', () => {
    expect(formatPct(83.7)).toBe('83.7%');
    expect(formatPct(57)).toBe('57.0%');
  });

  it('shows 100% without decimals, as in the mockup', () => {
    expect(formatPct(100)).toBe('100%');
  });

  it('shows a dash when there is no percentage', () => {
    expect(formatPct(null)).toBe('—');
  });
});

describe('shortHash', () => {
  it('joins the first 8 and the last 4 characters with an ellipsis', () => {
    expect(shortHash('9f2c41d0aaaaaaaaaaaaaaaaaaaaaaaaaaaa7be1')).toBe('9f2c41d0…7be1');
  });

  it('leaves short values untouched', () => {
    expect(shortHash('abc123')).toBe('abc123');
  });
});

describe('formatDate', () => {
  it('shows month, day and year', () => {
    expect(formatDate('2026-05-15T19:12:00Z')).toBe('May 15, 2026');
  });

  it('uses the UTC day, so the same instant reads the same everywhere', () => {
    expect(formatDate('2026-01-01T00:30:00Z')).toBe('Jan 1, 2026');
  });

  it('returns the input when it is not a date', () => {
    expect(formatDate('not a date')).toBe('not a date');
  });
});

describe('formatHours', () => {
  it('uses singular and plural', () => {
    expect(formatHours(1)).toBe('1 hour');
    expect(formatHours(139)).toBe('139 hours');
  });

  it('keeps one decimal at most and adds thousands separators', () => {
    expect(formatHours(12.25)).toBe('12.3 hours');
    expect(formatHours(5123)).toBe('5,123 hours');
  });
});

describe('entryNumber', () => {
  it('pads ledger ids to four digits, as in the mockup', () => {
    expect(entryNumber(142)).toBe('#0142');
    expect(entryNumber(12345)).toBe('#12345');
  });
});
