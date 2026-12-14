// QueuePort fake: keeps every message with its options. It runs nothing: the test decides what to consume.
import type { QueuePort } from '../../src/ports';
import type { QueueMsg } from '../../src/core/types';
import { Faults } from './faults';

export interface Pushed { msg: QueueMsg; delaySeconds: number; serialKey: string | null }

export class FakeQueue implements QueuePort {
  messages: Pushed[] = [];
  /** queue.faults.fail('push') makes the next push throw without saving anything */
  readonly faults = new Faults();

  push(msg: QueueMsg, o: { delaySeconds: number; serialKey: string | null }): Promise<void> {
    return this.faults.run('push', () => { this.messages.push(structuredClone({ msg, delaySeconds: o.delaySeconds, serialKey: o.serialKey })); });
  }

  /** Returns the saved messages and empties the queue */
  take(): Pushed[] {
    const out = this.messages;
    this.messages = [];
    return out;
  }
}
