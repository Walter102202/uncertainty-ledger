// LlmPort over Forge LLM (@forge/llm 1.1.1). One of the few files that import @forge/*.
//
// run: the forced record_evaluation function, without temperature or top_p (Sonnet 5.5, Haiku 5.5 and Opus 5.5 do not
// accept them). Reads only choices[0] and its first call (choices[0].message.tool_calls[0]), which must be
// record_evaluation: another choice or another call never counts. The arguments can arrive as an object (that is how the
// SDK types them) or as JSON text (that covers Atlassian's agentic tutorial).
// runText: a single message, no function, and the text of choices[0]; only for the regression baseline.
//
// Errors: everything comes out as LlmError. 'model_unavailable' only when the model cannot be used: a 404 or 410, or an
// error that talks about the model, and list() confirms that model is not there. If list() also fails, only a 404 or 410
// counts: a 400 that names the model may be about a parameter.
// Everything else is 'failed': no function call, cut off for length, usage limit, moderation, network, timeout.
// Never switches models: evaluateEpic decides that.
import { chat, list } from '@forge/llm';
import { LlmError } from '../../ports';
import type { LlmPort } from '../../ports';
import { EVALUATION_TOOL } from '../../core/ai/tool';

const FUNCTION = EVALUATION_TOOL.function.name;
/** Anthropic says max_tokens; the OpenAI shape, length */
const CUT = new Set(['max_tokens', 'length']);
const MAX_MESSAGE = 300;

type Reply = Awaited<ReturnType<typeof chat>>;
type Choice = Reply['choices'][number];

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const clip = (s: string): string => (s.length > MAX_MESSAGE ? `${s.slice(0, MAX_MESSAGE)}…` : s);
const failed = (message: string): LlmError => new LlmError('failed', clip(message));

/** choices[0]: the only choice that is read */
function firstChoice(reply: unknown): Choice {
  const choices = isObject(reply) ? reply['choices'] : undefined;
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  if (!isObject(first)) throw failed('Forge LLM returned no choices');
  return first as unknown as Choice;
}

function tokensOf(reply: Reply): { inputTokens: number; outputTokens: number } {
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return { inputTokens: n(reply.usage?.input_tokens), outputTokens: n(reply.usage?.output_tokens) };
}

function rejectCut(choice: Choice): void {
  if (CUT.has(choice.finish_reason)) throw failed(`The model stopped at the output limit (finish_reason ${choice.finish_reason})`);
}

function readArgs(raw: unknown): Record<string, unknown> {
  let args = raw;
  if (typeof raw === 'string') {
    try { args = JSON.parse(raw); } catch { throw failed(`The ${FUNCTION} arguments are not valid JSON`); }
  }
  if (!isObject(args)) throw failed(`The ${FUNCTION} arguments are not an object`);
  return args;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (isObject(p) && typeof p['text'] === 'string' ? p['text'] : '')).join('');
}

// ---- errors

interface ApiErrorShape { status?: number; code?: string; message: string }

function shapeOf(e: unknown): ApiErrorShape {
  if (!isObject(e) && !(e instanceof Error)) return { message: String(e) };
  const o = e as Record<string, unknown>;
  return {
    status: typeof o['status'] === 'number' ? o['status'] : undefined,
    code: typeof o['code'] === 'string' ? o['code'] : undefined,
    message: typeof o['message'] === 'string' ? o['message'] : String(e),
  };
}

const MODEL_WORDS = /not found|not supported|unsupported|unknown|invalid|unavailable|retired|deprecated|does ?n[o']t exist|no longer|not available|not allowed|not enabled/i;

/** Does the API error say the model does not exist or cannot be used? An error without status (SDK validation, network) never does */
function looksLikeModel(s: ApiErrorShape): boolean {
  if (s.status === undefined || s.status === 429 || s.status >= 500) return false;
  if (s.status === 404 || s.status === 410) return true;
  const text = `${(s.code ?? '').replace(/_/g, ' ')} ${s.message}`;
  return /\bmodel\b/i.test(text) && MODEL_WORDS.test(text);
}

/** True if list() answers and the model is not there. With list() down, only if the error was a 404 or 410 */
async function modelMissing(model: string, s: ApiErrorShape): Promise<boolean> {
  try {
    const listed = await list();
    return !listed.models.some((m) => m.model === model);
  } catch {
    return s.status === 404 || s.status === 410;
  }
}

/**
 * Is Forge or the upstream service rate limiting? Regression run on Forge on 2026-12-09: all 10 cases of a
 * Haiku run came back with 503 PROXY_SERVER_FAILURE "Too many requests … rate-limiting this model".
 */
function looksBusy(s: ApiErrorShape): boolean {
  if (s.status === 429 || s.status === 503) return true;
  return /too many requests|rate.?limit|overloaded/i.test(`${s.code ?? ''} ${s.message}`);
}

async function toLlmError(e: unknown, model: string): Promise<LlmError> {
  if (e instanceof LlmError) return e;
  const s = shapeOf(e);
  const where = [s.status, s.code].filter((x) => x !== undefined).join(' ');
  const message = `Forge LLM ${where ? `${where}: ` : 'error: '}${s.message}`;
  if (looksBusy(s)) return new LlmError('busy', clip(message));
  if (looksLikeModel(s) && (await modelMissing(model, s))) return new LlmError('model_unavailable', clip(`${model} is not available. ${message}`));
  return failed(message);
}

async function call(prompt: Parameters<typeof chat>[0]): Promise<Reply> {
  try {
    return await chat(prompt);
  } catch (e) {
    throw await toLlmError(e, prompt.model);
  }
}

export function makeForgeLlm(): LlmPort {
  return {
    async run(req) {
      const reply = await call({
        model: req.model,
        messages: [{ role: 'system', content: req.system }, { role: 'user', content: req.user }],
        tools: [EVALUATION_TOOL],
        tool_choice: { type: 'function', function: { name: FUNCTION } },
        max_completion_tokens: req.maxOutputTokens,
      });
      const choice = firstChoice(reply);
      rejectCut(choice);
      const toolCall = choice.message?.tool_calls?.[0];
      if (toolCall?.function?.name !== FUNCTION) {
        throw failed(`The model did not call ${FUNCTION} (finish_reason ${choice.finish_reason || 'none'})`);
      }
      return { args: readArgs(toolCall.function.arguments), ...tokensOf(reply) };
    },

    async runText(req) {
      const reply = await call({
        model: req.model,
        messages: [{ role: 'user', content: req.prompt }],
        max_completion_tokens: req.maxOutputTokens,
      });
      const choice = firstChoice(reply);
      rejectCut(choice);
      const text = textOf(choice.message?.content);
      if (text.trim() === '') throw failed('The model returned no text');
      return { text, ...tokensOf(reply) };
    },
  };
}
