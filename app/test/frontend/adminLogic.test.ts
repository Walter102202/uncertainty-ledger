import { describe, expect, it } from 'vitest';
import type { AdminView } from '../../src/core/types';
import {
  RATE_FORMAT_ERROR, businessCodeError, centsToInput, einError, fiscalYearOptions, isSamplePerson, parseDollars, rateInputError, ratesToSave,
} from '../../src/frontend/shared/adminLogic';

describe('parseDollars', () => {
  it('reads plain dollars and cents typed by finance', () => {
    expect(parseDollars('85')).toBe(8500);
    expect(parseDollars('$95.50')).toBe(9550);
    expect(parseDollars(' 92.5 ')).toBe(9250);
  });

  it('rejects any amount that is not plain, and never reinterprets it', () => {
    expect(parseDollars('95,50')).toBeNull();
    expect(parseDollars('1,234.50')).toBeNull();
    expect(parseDollars('$1,234')).toBeNull();
    expect(parseDollars('95.')).toBeNull();
    expect(parseDollars('.5')).toBeNull();
    expect(parseDollars('95 50')).toBeNull();
    expect(parseDollars('1e3')).toBeNull();
  });

  it('says how to write the amount', () => {
    expect(RATE_FORMAT_ERROR).toBe('Use a plain amount in dollars, like 95 or 95.50, without commas.');
  });

  it('rejects what is not a positive amount', () => {
    expect(parseDollars('')).toBeNull();
    expect(parseDollars('abc')).toBeNull();
    expect(parseDollars('-5')).toBeNull();
    expect(parseDollars('0')).toBeNull();
    expect(parseDollars('1.234')).toBeNull();
  });
});

describe('centsToInput', () => {
  it('shows whole dollars without decimals and keeps cents when there are some', () => {
    expect(centsToInput(8500)).toBe('85');
    expect(centsToInput(9250)).toBe('92.50');
    expect(centsToInput(null)).toBe('');
  });
});

describe('ratesToSave', () => {
  const people: AdminView['people'] = [
    { person: { key: 'acc-1', name: 'Ana Ruiz' }, hours: 120, rate: { person: 'acc-1', name: 'Ana Ruiz', hourlyCostCents: 9000, rateClass: 'research' } },
    { person: { key: 'acc-2', name: 'Luis Soto' }, hours: 40, rate: null },
    { person: { key: 'acc-3', name: 'Kim Lee' }, hours: 8, rate: null },
    { person: { key: 'sample:ben', name: 'Ben Okoro' }, hours: 300, rate: { person: 'sample:ben', name: 'Ben Okoro', hourlyCostCents: 9500, rateClass: 'research' } },
  ];

  it('sends one rate per person with a cost, leaving sample people and empty rows out', () => {
    const out = ratesToSave(people, {
      'acc-1': { cost: '95', rateClass: 'research' },
      'acc-2': { cost: '150', rateClass: 'supervision' },
      'acc-3': { cost: '', rateClass: 'support' },
      'sample:ben': { cost: '1', rateClass: 'support' },
    });
    expect(out).toEqual({
      rates: [
        { person: 'acc-1', name: 'Ana Ruiz', hourlyCostCents: 9500, rateClass: 'research' },
        { person: 'acc-2', name: 'Luis Soto', hourlyCostCents: 15000, rateClass: 'supervision' },
      ],
      invalid: [],
    });
  });

  it('keeps the stored rate when the row was not edited', () => {
    expect(ratesToSave(people, {}).rates).toEqual([{ person: 'acc-1', name: 'Ana Ruiz', hourlyCostCents: 9000, rateClass: 'research' }]);
  });

  it('names the people whose cost cannot be read', () => {
    expect(ratesToSave(people, { 'acc-2': { cost: 'ten', rateClass: 'research' } }).invalid).toEqual(['Luis Soto']);
  });

  it('does not save anything when one cost is written with a comma, and names that person', () => {
    expect(ratesToSave(people, { 'acc-2': { cost: '95,50', rateClass: 'research' } }).invalid).toEqual(['Luis Soto']);
  });

  it('gives each cost field its own visible error', () => {
    expect(rateInputError('95,50')).toBe(RATE_FORMAT_ERROR);
    expect(rateInputError('95.50')).toBeNull();
    expect(rateInputError('')).toBeNull();
  });

  it('recognizes sample people by their key', () => {
    expect(isSamplePerson('sample:ben')).toBe(true);
    expect(isSamplePerson('5b10ac8d82e05b22cc7d4ef5')).toBe(false);
  });
});

describe('entity fields', () => {
  it('checks the EIN and the business activity code', () => {
    expect(einError('')).toBeNull();
    expect(einError('12-3456789')).toBeNull();
    expect(einError('123456789')).toBeNull();
    expect(einError('12-345')).toBe('An EIN has 9 digits, like 12-3456789.');
    expect(businessCodeError('')).toBeNull();
    expect(businessCodeError('541511')).toBeNull();
    expect(businessCodeError('5415')).toBe('The business activity code has 6 digits.');
  });

  it('offers last year, this year and next year', () => {
    expect(fiscalYearOptions(new Date('2026-12-08T12:00:00Z'))).toEqual([2025, 2026, 2027]);
  });
});
