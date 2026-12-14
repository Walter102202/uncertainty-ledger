// Faults on request for the fakes. Every fake method goes through run(name, body).
//   fakes.store.faults.fail('addEvaluation')                         the next call throws, doing nothing
//   fakes.jira.faults.fail('postAnswerComment', { after: true })      does the work and then throws (lost response)
//   fakes.queue.faults.fail('push', { times: Infinity })             always fails, until clear()
export interface FaultPlan { error?: Error; after?: boolean; times?: number }

export class Faults {
  /** Names of the methods called, in order */
  readonly calls: string[] = [];
  private plans = new Map<string, { error: Error | undefined; after: boolean; times: number }[]>();

  fail(method: string, o: FaultPlan = {}): this {
    const list = this.plans.get(method) ?? [];
    list.push({ error: o.error, after: o.after ?? false, times: o.times ?? 1 });
    this.plans.set(method, list);
    return this;
  }

  clear(): void { this.plans.clear(); }

  async run<T>(method: string, body: () => T | Promise<T>): Promise<T> {
    this.calls.push(method);
    const plan = this.take(method);
    if (plan && !plan.after) throw plan.error;
    const out = await body();
    if (plan) throw plan.error;
    return out;
  }

  private take(method: string): { error: Error; after: boolean } | null {
    const list = this.plans.get(method);
    const head = list?.[0];
    if (!list || !head) return null;
    head.times -= 1;
    if (head.times <= 0) list.shift();
    return { error: head.error ?? new Error(`Fake failure: ${method}`), after: head.after };
  }
}
