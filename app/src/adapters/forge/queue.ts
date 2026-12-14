// QueuePort over the Forge queue (@forge/events 3.x). A single queue; its consumer is in src/entry/consumers.ts.
// serialKey goes as concurrency { key, limit: 1 }: Forge never runs two messages with the same key at once
// (the key applies to the whole installation, not just this queue). Delivery is "at least once".
import { Queue, type PushEvent } from '@forge/events';
import type { QueueMsg } from '../../core/types';
import type { QueuePort } from '../../ports';

/** The queue key. The manifest names it in consumer.queue */
export const QUEUE_KEY = 'ul-work';
const MAX_DELAY_SECONDS = 900;

/** The docs do not say which characters a concurrency key accepts: the ones of queue keys are used */
export function concurrencyKey(serialKey: string): string {
  return serialKey.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** What a message asks for, for the log: the epic and the reason, or the job and its item */
export function describeMsg(msg: QueueMsg): string {
  if (msg.t === 'evaluate') return `evaluate ${msg.epic} (${msg.reason})`;
  if (msg.t === 'job') return `job ${msg.jobId} item ${msg.item}`;
  return msg.t;
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A push that fails is logged with what it asked for and still fails for the caller. That way one can see, for example, the epic
 * of a Jira event that could not be queued: ingestEvent neither throws nor returns that failure.
 */
export function makeForgeQueue(queue: Pick<Queue, 'push'> = new Queue({ key: QUEUE_KEY })): QueuePort {
  return {
    async push(msg, o) {
      const event: PushEvent = { body: { ...msg } };
      const delay = Math.min(MAX_DELAY_SECONDS, Math.max(0, Math.round(o.delaySeconds)));
      if (delay > 0) event.delayInSeconds = delay;
      if (o.serialKey !== null) event.concurrency = { key: concurrencyKey(o.serialKey), limit: 1 };
      try {
        await queue.push(event);
      } catch (e) {
        console.error(`queue: could not queue ${describeMsg(msg)}: ${errorText(e)}`);
        throw e;
      }
    },
  };
}
