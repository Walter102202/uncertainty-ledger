import { describe, expect, it } from 'vitest';
import { Faults } from './faults';

describe('Faults', () => {
  it('runs the body and records the call when nothing is planned', async () => {
    const f = new Faults();
    expect(await f.run('m', () => 7)).toBe(7);
    expect(f.calls).toEqual(['m']);
  });

  it('fail() throws before the body, once by default', async () => {
    const f = new Faults();
    let ran = 0;
    f.fail('m');
    await expect(f.run('m', () => { ran++; return 1; })).rejects.toThrow('Fake failure: m');
    expect(ran).toBe(0);
    expect(await f.run('m', () => { ran++; return 2; })).toBe(2);
    expect(ran).toBe(1);
  });

  it('fail() with after runs the body and then throws (a lost response)', async () => {
    const f = new Faults();
    let ran = 0;
    const err = new Error('timeout');
    f.fail('m', { after: true, error: err });
    await expect(f.run('m', () => { ran++; })).rejects.toBe(err);
    expect(ran).toBe(1);
  });

  it('times and Infinity keep failing; plans queue in order; other methods are untouched', async () => {
    const f = new Faults();
    f.fail('m', { times: 2, error: new Error('a') }).fail('m', { error: new Error('b') });
    await expect(f.run('m', () => 0)).rejects.toThrow('a');
    expect(await f.run('other', () => 'ok')).toBe('ok');
    await expect(f.run('m', () => 0)).rejects.toThrow('a');
    await expect(f.run('m', () => 0)).rejects.toThrow('b');
    expect(await f.run('m', () => 3)).toBe(3);
    f.fail('n', { times: Infinity });
    for (let i = 0; i < 5; i++) await expect(f.run('n', () => 0)).rejects.toThrow();
    f.clear();
    expect(await f.run('n', () => 4)).toBe(4);
  });

  it('a synchronous throw in the body becomes a rejection', async () => {
    const f = new Faults();
    await expect(f.run('m', () => { throw new Error('inside'); })).rejects.toThrow('inside');
  });
});
