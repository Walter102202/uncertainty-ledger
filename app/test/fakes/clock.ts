// Clock fake: a fixed time that only moves by hand, and deterministic ids (id-1, id-2, …).
import type { Clock } from '../../src/ports';

export const DEFAULT_NOW = '2026-12-08T12:00:00.000Z';

export interface Span { days?: number; hours?: number; minutes?: number; seconds?: number; ms?: number }

export class FakeClock implements Clock {
  private t: number;
  private ids = 0;

  constructor(start: string = DEFAULT_NOW) { this.t = Date.parse(start); }

  now(): string { return new Date(this.t).toISOString(); }
  /** YYYY-MM-DD of the current time, in UTC: the `day` of reserveUsage */
  today(): string { return this.now().slice(0, 10); }
  newId(): string { this.ids += 1; return `id-${this.ids}`; }

  /** Advances and returns the new time. A number means milliseconds */
  advance(by: Span | number): string {
    const d = typeof by === 'number' ? by
      : (by.days ?? 0) * 86_400_000 + (by.hours ?? 0) * 3_600_000 + (by.minutes ?? 0) * 60_000 + (by.seconds ?? 0) * 1000 + (by.ms ?? 0);
    this.t += d;
    return this.now();
  }
  set(iso: string): void { this.t = Date.parse(iso); }
}
