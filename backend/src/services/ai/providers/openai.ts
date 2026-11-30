import OpenAI from 'openai';
import env from '../../../config/env';
import { AppError, errProp } from '../../../lib/errors';
import type { AiProvider, AiRequest } from '../types';

let client: OpenAI | null = null;
const getClient = () => (client ??= new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 2, timeout: 10 * 60 * 1000 }));

/** Reasoning models accept `reasoning.effort`; classic chat models reject it. */
const isReasoningModel = (model: string) => /^(gpt-5|gpt-6|o\d)/.test(model);

/**
 * Convert the app's common (Anthropic-shaped) request into Responses API input.
 * Exported for unit tests.
 */
function toResponsesInput({ system, messages }: Pick<AiRequest, 'system' | 'messages'>) {
  const instructions = (system || []).map((b) => b.text).join('\n\n');
  const input = messages.map((m) => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    return {
      role: m.role,
      content: m.content.map((part) => {
        if (part.type === 'image') {
          return {
            type: 'input_image',
            detail: 'auto',
            image_url: `data:${part.source.media_type};base64,${part.source.data}`,
          };
        }
        return { type: m.role === 'assistant' ? 'output_text' : 'input_text', text: part.text };
      }),
    };
  });
  return { instructions, input };
}

const provider: AiProvider = {
  key: 'openai',
  name: 'OpenAI',
  get model() {
    return env.OPENAI_MODEL;
  },
  isEnabled: () => Boolean(env.OPENAI_API_KEY),

  async complete({ system, messages, maxTokens = 16000, effort = 'medium', format }: AiRequest) {
    const openai = getClient();
    const { instructions, input } = toResponsesInput({ system, messages });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const response = await openai.responses.create({
      model: env.OPENAI_MODEL,
      instructions,
      input,
      max_output_tokens: maxTokens,
      store: false, // don't keep animal records on OpenAI's side
      ...(isReasoningModel(env.OPENAI_MODEL) && { reasoning: { effort } }),
      ...(format && {
        text: { format: { type: 'json_schema', name: format.name || 'response', schema: format.schema, strict: true } },
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const refusal = (response.output || [])
      .flatMap((item) => (item.type === 'message' ? item.content : []))
      .find((c) => (c as { type: string }).type === 'refusal');
    if (refusal) {
      const err = new AppError(422, 'The AI assistant declined to answer this request. Please rephrase or consult a veterinarian.', 'AI_REFUSAL');
      err.retryable = false;
      throw err;
    }
    const text = (response.output_text || '').trim();
    if (!text) throw new AppError(502, 'The AI assistant returned an empty response', 'AI_EMPTY');
    return {
      text,
      truncated: response.status === 'incomplete',
      provider: 'openai',
      model: response.model,
      usage: { inputTokens: response.usage?.input_tokens ?? null, outputTokens: response.usage?.output_tokens ?? null },
    };
  },

  isRetryable(err: unknown) {
    if (errProp(err, 'retryable') === false) return false;
    if (err instanceof OpenAI.APIConnectionError) return true;
    if (err instanceof OpenAI.APIError) return err.status === 429 || err.status === 408 || (err.status ?? 0) >= 500;
    return true;
  },
};

export default provider;
export { toResponsesInput };
