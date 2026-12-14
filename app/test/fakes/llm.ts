// LlmPort fake: a queue of replies or errors per method, and a record of what was requested.
//   llm.returns(args)                                   the next call to run() returns those arguments
//   llm.throws(new LlmError('model_unavailable', '…'))  the next one throws that error
//   llm.answer((req) => args)                            with an empty queue, replies with this function (may throw)
// With no reply in the queue and no function: throws a plain Error ('FakeLlm: no reply queued …'), and the call stays in calls.
import type { LlmPort } from '../../src/ports';

export type RunRequest = Parameters<LlmPort['run']>[0];
export type TextRequest = Parameters<LlmPort['runText']>[0];
export interface Tokens { inputTokens?: number; outputTokens?: number }
type RunResult = Awaited<ReturnType<LlmPort['run']>>;
type TextResult = Awaited<ReturnType<LlmPort['runText']>>;

export const DEFAULT_TOKENS = { inputTokens: 1000, outputTokens: 200 } as const;

export class FakeLlm implements LlmPort {
  /** Every request to run(), in order */
  readonly calls: RunRequest[] = [];
  /** Every request to runText(), in order */
  readonly textCalls: TextRequest[] = [];
  private runQueue: ((req: RunRequest) => RunResult)[] = [];
  private textQueue: ((req: TextRequest) => TextResult)[] = [];
  private responder: ((req: RunRequest) => unknown) | null = null;
  private textResponder: ((req: TextRequest) => string) | null = null;

  returns(args: unknown, t: Tokens = {}): this {
    this.runQueue.push(() => ({ args: structuredClone(args), ...tokens(t) }));
    return this;
  }
  throws(err: Error): this {
    this.runQueue.push(() => { throw err; });
    return this;
  }
  answer(fn: (req: RunRequest) => unknown): this { this.responder = fn; return this; }

  returnsText(text: string, t: Tokens = {}): this {
    this.textQueue.push(() => ({ text, ...tokens(t) }));
    return this;
  }
  throwsText(err: Error): this {
    this.textQueue.push(() => { throw err; });
    return this;
  }
  answerText(fn: (req: TextRequest) => string): this { this.textResponder = fn; return this; }

  /** Queued replies nobody has asked for yet (from both methods) */
  pending(): number { return this.runQueue.length + this.textQueue.length; }

  async run(req: RunRequest): Promise<RunResult> {
    this.calls.push(structuredClone(req));
    const step = this.runQueue.shift();
    if (step) return step(req);
    if (this.responder) return { args: this.responder(req), ...DEFAULT_TOKENS };
    throw new Error('FakeLlm: no reply queued for run()');
  }

  async runText(req: TextRequest): Promise<TextResult> {
    this.textCalls.push(structuredClone(req));
    const step = this.textQueue.shift();
    if (step) return step(req);
    if (this.textResponder) return { text: this.textResponder(req), ...DEFAULT_TOKENS };
    throw new Error('FakeLlm: no reply queued for runText()');
  }
}

function tokens(t: Tokens): { inputTokens: number; outputTokens: number } {
  return { inputTokens: t.inputTokens ?? DEFAULT_TOKENS.inputTokens, outputTokens: t.outputTokens ?? DEFAULT_TOKENS.outputTokens };
}
