import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PushEvent } from '@forge/events';
import { QUEUE_KEY, concurrencyKey, makeForgeQueue } from '../../src/adapters/forge/queue';

function recorder() {
  const pushed: PushEvent[] = [];
  return { pushed, queue: { push: async (e: PushEvent | PushEvent[]) => { pushed.push(...(Array.isArray(e) ? e : [e])); return { jobId: 'j' }; } } };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('makeForgeQueue: QueuePort over @forge/events', () => {
  it('a push that fails is logged with what it was for (epic and reason, or job and item) and still fails for the caller', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = makeForgeQueue({ push: async () => { throw new Error('rate limited'); } });
    await expect(q.push({ t: 'evaluate', epic: 'PW-1500', reason: 'event' }, { delaySeconds: 20, serialKey: 'PW-1500' })).rejects.toThrow('rate limited');
    await expect(q.push({ t: 'job', jobId: 7, item: 3 }, { delaySeconds: 0, serialKey: null })).rejects.toThrow('rate limited');
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines[0]).toContain('evaluate PW-1500 (event)');
    expect(lines[0]).toContain('rate limited');
    expect(lines[1]).toContain('job 7 item 3');
  });

  it('uses one queue, whose key is the one the consumer listens to in the manifest', () => {
    expect(QUEUE_KEY).toBe('ul-work');
  });

  it('puts the message in body and serializes by key with limit 1', async () => {
    const r = recorder();
    await makeForgeQueue(r.queue).push({ t: 'evaluate', epic: 'PW-1500', reason: 'event' }, { delaySeconds: 20, serialKey: 'PW-1500' });
    expect(r.pushed).toEqual([{ body: { t: 'evaluate', epic: 'PW-1500', reason: 'event' }, delayInSeconds: 20, concurrency: { key: 'PW-1500', limit: 1 } }]);
  });

  it('without a serial key, sends no concurrency and no zero delay', async () => {
    const r = recorder();
    await makeForgeQueue(r.queue).push({ t: 'sweep' }, { delaySeconds: 0, serialKey: null });
    expect(r.pushed).toEqual([{ body: { t: 'sweep' } }]);
  });

  it('keeps the delay inside what Forge accepts (0 to 900 seconds, whole)', async () => {
    const r = recorder();
    const q = makeForgeQueue(r.queue);
    await q.push({ t: 'migrate' }, { delaySeconds: 5000, serialKey: null });
    await q.push({ t: 'migrate' }, { delaySeconds: -3, serialKey: null });
    await q.push({ t: 'migrate' }, { delaySeconds: 2.6, serialKey: null });
    expect(r.pushed.map((e) => e.delayInSeconds)).toEqual([900, undefined, 3]);
  });

  it('writes the concurrency key with the characters Forge allows in keys', () => {
    expect(concurrencyKey('PW-1500')).toBe('PW-1500');
    expect(concurrencyKey('seed:SBX')).toBe('seed_SBX');
    expect(concurrencyKey('a b/c')).toBe('a_b_c');
  });

  it('lets a failed push reach the caller, which decides (requestEvaluation clears its mark)', async () => {
    const q = makeForgeQueue({ push: async () => { throw new Error('rate limited'); } });
    await expect(q.push({ t: 'sweep' }, { delaySeconds: 0, serialKey: null })).rejects.toThrow('rate limited');
  });
});
