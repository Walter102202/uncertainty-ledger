// makeForgeLlm over a stubbed @forge/llm: every response shape and every error.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@forge/llm', () => ({ chat: vi.fn(), list: vi.fn() }));

import { chat, list } from '@forge/llm';
import { makeForgeLlm } from '../../src/adapters/forge/llm';
import { LlmError } from '../../src/ports';
import { EVALUATION_TOOL } from '../../src/core/ai/tool';

const chatMock = vi.mocked(chat);
const listMock = vi.mocked(list);

const MODEL = 'claude-sonnet-5-5';
const RUN = { model: MODEL, system: 'the rules', user: 'the epic', maxOutputTokens: 4000 };
const TEXT = { model: MODEL, prompt: 'one message', maxOutputTokens: 4000 };
const ARGS = { verdict: 'routine', reason: 'r', evidence: [], tests: {}, issues: [], questions: [], info_sought: [] };

/** A chat response with a call to the function */
function toolReply(args: unknown, o: { name?: string; finish?: string; usage?: object | null } = {}) {
  return {
    choices: [{
      finish_reason: o.finish ?? 'tool_use', index: 0,
      message: { role: 'assistant' as const, content: '', tool_calls: [{ id: 'call-1', type: 'function' as const, index: 0, function: { name: o.name ?? 'record_evaluation', arguments: args as object } }] },
    }],
    ...(o.usage === null ? {} : { usage: o.usage ?? { input_tokens: 7000, output_tokens: 900, total_tokens: 7900 } }),
  };
}

/** A chat response with text only */
function textReply(content: string | { type: 'text'; text: string }[], o: { finish?: string; usage?: object } = {}) {
  return {
    choices: [{ finish_reason: o.finish ?? 'end_turn', index: 0, message: { role: 'assistant' as const, content } }],
    usage: o.usage ?? { input_tokens: 5000, output_tokens: 300 },
  };
}

/** An error shaped like ForgeLlmAPIError (the class is not exported from @forge/llm) */
function apiError(status: number, message: string, code = 'UNKNOWN_ERROR'): Error {
  return Object.assign(new Error(message), { name: 'ForgeLlmAPIError', status, statusText: 'x', code });
}

const models = (...ids: string[]) => ({
  models: ids.map((model) => ({ model, status: 'active' as const, class: 'sonnet' as const, pricing: { inputCreditsPerMillionTokens: 20, outputCreditsPerMillionTokens: 20 } })),
});

async function caught(p: Promise<unknown>): Promise<LlmError> {
  try { await p; } catch (e) {
    expect(e).toBeInstanceOf(LlmError);
    return e as LlmError;
  }
  throw new Error('expected LlmError');
}

beforeEach(() => {
  chatMock.mockReset();
  listMock.mockReset();
});

describe('run: what it asks for', () => {
  it('sends the rules and the epic, the forced function and the output limit, without temperature or top_p', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS));
    await makeForgeLlm().run(RUN);
    expect(chatMock).toHaveBeenCalledTimes(1);
    const prompt = chatMock.mock.calls[0]![0];
    expect(prompt).toEqual({
      model: MODEL,
      messages: [{ role: 'system', content: 'the rules' }, { role: 'user', content: 'the epic' }],
      tools: [EVALUATION_TOOL],
      tool_choice: { type: 'function', function: { name: 'record_evaluation' } },
      max_completion_tokens: 4000,
    });
    expect(prompt).not.toHaveProperty('temperature');
    expect(prompt).not.toHaveProperty('top_p');
  });
});

describe('run: every response shape', () => {
  it('returns the arguments when they come as an object, with the usage tokens', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS));
    expect(await makeForgeLlm().run(RUN)).toEqual({ args: ARGS, inputTokens: 7000, outputTokens: 900 });
  });

  it('reads the arguments when they come as JSON text', async () => {
    chatMock.mockResolvedValue(toolReply(JSON.stringify(ARGS)));
    expect((await makeForgeLlm().run(RUN)).args).toEqual(ARGS);
  });

  it('without usage, the tokens stay at zero', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS, { usage: null }));
    const r = await makeForgeLlm().run(RUN);
    expect([r.inputTokens, r.outputTokens]).toEqual([0, 0]);
  });

  it('accepts a finish_reason other than tool_use if the call came complete', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS, { finish: 'end_turn' }));
    expect((await makeForgeLlm().run(RUN)).args).toEqual(ARGS);
  });

  it('reads only the first call: if it is another function, it fails even if record_evaluation comes after', async () => {
    const reply = toolReply(ARGS);
    reply.choices[0]!.message.tool_calls.unshift({ id: 'c0', type: 'function', index: 0, function: { name: 'other', arguments: {} } });
    chatMock.mockResolvedValue(reply);
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('reads only the first choice: if it did not call the function, it fails even if another choice does', async () => {
    const second = toolReply(ARGS).choices[0]!;
    chatMock.mockResolvedValue({
      choices: [{ finish_reason: 'end_turn', index: 0, message: { role: 'assistant', content: '', tool_calls: [] } }, { ...second, index: 1 }],
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('the length cutoff is checked on the first choice', async () => {
    const first = toolReply(ARGS).choices[0]!;
    chatMock.mockResolvedValue({ choices: [first, { finish_reason: 'max_tokens', index: 1, message: { role: 'assistant', content: 'x' } }] });
    expect((await makeForgeLlm().run(RUN)).args).toEqual(ARGS);
  });

  it('fails if the model answered in text without calling the function', async () => {
    chatMock.mockResolvedValue(textReply('I think it is routine.'));
    const e = await caught(makeForgeLlm().run(RUN));
    expect(e.kind).toBe('failed');
    expect(e.message).toMatch(/record_evaluation/);
  });

  it('fails if it called another function', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS, { name: 'something_else' }));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('fails if it was cut off for length, even if it has a call', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS, { finish: 'max_tokens' }));
    const e = await caught(makeForgeLlm().run(RUN));
    expect(e.kind).toBe('failed');
    expect(e.message).toMatch(/max_tokens/);
  });

  it('fails if it was cut off for length under the name length', async () => {
    chatMock.mockResolvedValue(toolReply(ARGS, { finish: 'length' }));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('fails if the text arguments are not JSON', async () => {
    chatMock.mockResolvedValue(toolReply('{"verdict": "routine", '));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('fails if the arguments are not an object', async () => {
    for (const bad of [null, '[1, 2]', '"routine"', 42]) {
      chatMock.mockResolvedValueOnce(toolReply(bad));
      expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
    }
  });

  it('fails if the response has no choices', async () => {
    for (const bad of [{ choices: [] }, {}, null]) {
      chatMock.mockResolvedValueOnce(bad as never);
      expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
    }
  });
});

describe('run: every error', () => {
  // Regression run on Forge, 2026-12-09: all 10 cases of a run with Haiku came back with this error
  it('a 503 PROXY_SERVER_FAILURE for too many requests, or a 429, is busy and does not call list()', async () => {
    for (const err of [
      apiError(503, 'Too many requests. The upstream AI service is currently rate-limiting this model. Please retry after a short delay.', 'PROXY_SERVER_FAILURE'),
      apiError(429, 'Too Many Requests'),
      apiError(503, 'Service Unavailable'),
    ]) {
      chatMock.mockRejectedValueOnce(err);
      expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('busy');
    }
    expect(listMock).not.toHaveBeenCalled();
  });

  it('a 404 with a model that is not in list() is model_unavailable, and does not try another model', async () => {
    chatMock.mockRejectedValue(apiError(404, 'Not Found'));
    listMock.mockResolvedValue(models('claude-haiku-5-5', 'claude-opus-5-5'));
    const e = await caught(makeForgeLlm().run(RUN));
    expect(e.kind).toBe('model_unavailable');
    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(chatMock.mock.calls[0]![0].model).toBe(MODEL);
  });

  it('with list() down, a 404 is model_unavailable', async () => {
    chatMock.mockRejectedValue(apiError(404, 'Not Found'));
    listMock.mockRejectedValue(new Error('network'));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('model_unavailable');
  });

  it('with list() down, a 400 that mentions the model is failed: it may be a parameter', async () => {
    for (const err of [
      apiError(400, 'Model claude-sonnet-5-5 is not supported', 'INVALID_MODEL'),
      apiError(400, 'Invalid request: the model does not support this parameter', 'INVALID_PARAMETER'),
    ]) {
      chatMock.mockRejectedValueOnce(err);
      listMock.mockRejectedValueOnce(new Error('network'));
      expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
    }
  });

  it('a MODEL_NOT_FOUND code is model_unavailable', async () => {
    chatMock.mockRejectedValue(apiError(400, 'Bad request', 'MODEL_NOT_FOUND'));
    listMock.mockResolvedValue(models('claude-haiku-5-5'));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('model_unavailable');
  });

  it('an error that looks like a model error while the model is in list() is failed', async () => {
    chatMock.mockRejectedValue(apiError(404, 'Not Found'));
    listMock.mockResolvedValue(models(MODEL));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('a usage limit (429) is busy (since 2026-12-09: moves to the fallback) and does not call list()', async () => {
    chatMock.mockRejectedValue(apiError(429, 'Too Many Requests', 'RATE_LIMITED'));
    const e = await caught(makeForgeLlm().run(RUN));
    expect(e.kind).toBe('busy');
    expect(e.message).toMatch(/429/);
    expect(listMock).not.toHaveBeenCalled();
  });

  it('a moderation block (400 without mentioning the model) is failed', async () => {
    chatMock.mockRejectedValue(apiError(400, 'Request blocked by content moderation'));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
    expect(listMock).not.toHaveBeenCalled();
  });

  it('an SDK validation error is failed', async () => {
    chatMock.mockRejectedValue(Object.assign(new Error('The payload is invalid: Model is required.'), { name: 'PromptValidationError' }));
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });

  it('a network or timeout error is failed', async () => {
    chatMock.mockRejectedValue(new Error('socket hang up'));
    const e = await caught(makeForgeLlm().run(RUN));
    expect(e.kind).toBe('failed');
    expect(e.message).toMatch(/socket hang up/);
  });

  it('something thrown that is not an Error is also failed', async () => {
    chatMock.mockRejectedValue('boom');
    expect((await caught(makeForgeLlm().run(RUN))).kind).toBe('failed');
  });
});

describe('runText', () => {
  it('sends a single message, without a function, without temperature or top_p', async () => {
    chatMock.mockResolvedValue(textReply('{"veredicto": "califica"}'));
    await makeForgeLlm().runText(TEXT);
    expect(chatMock.mock.calls[0]![0]).toEqual({
      model: MODEL, messages: [{ role: 'user', content: 'one message' }], max_completion_tokens: 4000,
    });
  });

  it('returns the text and the tokens', async () => {
    chatMock.mockResolvedValue(textReply('{"veredicto": "califica"}'));
    expect(await makeForgeLlm().runText(TEXT)).toEqual({ text: '{"veredicto": "califica"}', inputTokens: 5000, outputTokens: 300 });
  });

  it('joins the text when it comes in parts', async () => {
    chatMock.mockResolvedValue(textReply([{ type: 'text', text: '{"veredicto": ' }, { type: 'text', text: '"califica"}' }]));
    expect((await makeForgeLlm().runText(TEXT)).text).toBe('{"veredicto": "califica"}');
  });

  it('reads only the first choice', async () => {
    const reply = textReply('{"veredicto": "califica"}');
    chatMock.mockResolvedValue({ ...reply, choices: [...reply.choices, { finish_reason: 'end_turn', index: 1, message: { role: 'assistant', content: ' and more' } }] });
    expect((await makeForgeLlm().runText(TEXT)).text).toBe('{"veredicto": "califica"}');
  });

  it('fails if it was cut off for length', async () => {
    chatMock.mockResolvedValue(textReply('{"veredicto": "cal', { finish: 'max_tokens' }));
    expect((await caught(makeForgeLlm().runText(TEXT))).kind).toBe('failed');
  });

  it('fails if it has no text', async () => {
    chatMock.mockResolvedValue(textReply('   '));
    expect((await caught(makeForgeLlm().runText(TEXT))).kind).toBe('failed');
  });

  it('classifies the errors the same as run', async () => {
    chatMock.mockRejectedValue(apiError(404, 'Not Found'));
    listMock.mockResolvedValue(models('claude-haiku-5-5'));
    expect((await caught(makeForgeLlm().runText(TEXT))).kind).toBe('model_unavailable');
  });
});
