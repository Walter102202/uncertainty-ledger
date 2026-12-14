// GraphPort fake: what the graph returns per ticket key. By default, [].
import type { GraphPort } from '../../src/ports';
import type { LinkedItem } from '../../src/core/types';
import { Faults } from './faults';

export class FakeGraph implements GraphPort {
  readonly calls: { issueId: string; issueKey: string }[] = [];
  readonly faults = new Faults();
  private byIssue = new Map<string, LinkedItem[] | 'unavailable'>();

  set(issueKey: string, items: LinkedItem[] | 'unavailable'): this {
    this.byIssue.set(issueKey, structuredClone(items));
    return this;
  }

  linkedEvidence(issueId: string, issueKey: string): Promise<LinkedItem[] | 'unavailable'> {
    this.calls.push({ issueId, issueKey });
    return this.faults.run('linkedEvidence', () => structuredClone(this.byIssue.get(issueKey) ?? []));
  }
}
