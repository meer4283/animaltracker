import Anthropic from '@anthropic-ai/sdk';
import env from '../../../config/env';
import { AppError, errProp } from '../../../lib/errors';
import type { AiProvider, AiRequest } from '../types';

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 }));

// Models that accept the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5']);

const provider: AiProvider = {
  key: 'anthropic',
  name: 'Anthropic Claude',
  get model() {
    return env.AI_MODEL;
  },
  isEnabled: () => Boolean(env.ANTHROPIC_API_KEY),

  /**
   * req: { system: [{type:'text', text, cache_control?}], messages, maxTokens, effort, format }
   * Messages use the Anthropic content-block shape, which is the app's common format.
   */
  async complete({ system, messages, maxTokens = 16000, effort = 'medium', format }: AiRequest) {
    const anthropic = getClient();
    const useFallback = FALLBACK_MODELS.has(env.AI_MODEL);
    // Typed loosely: output_config / fallbacks are newer than some SDK type releases.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const params: any = {
      model: env.AI_MODEL,
      max_tokens: maxTokens,
      system,
      messages,
      output_config: { effort, ...(format && { format: { type: 'json_schema', schema: format.schema } }) },
      ...(useFallback && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    };
    // Stream + finalMessage avoids HTTP timeouts on long answers.
    const stream = useFallback ? anthropic.beta.messages.stream(params) : anthropic.messages.stream(params);
    const message = (await stream.finalMessage()) as Anthropic.Message;

    if (message.stop_reason === 'refusal') {
      const err = new AppError(422, 'The AI assistant declined to answer this request. Please rephrase or consult a veterinarian.', 'AI_REFUSAL');
      err.retryable = false;
      throw err;
    }
    const text = message.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map((b) => b.text).join('').trim();
    if (!text) throw new AppError(502, 'The AI assistant returned an empty response', 'AI_EMPTY');
    return {
      text,
      truncated: message.stop_reason === 'max_tokens',
      provider: 'anthropic',
      model: message.model,
      usage: { inputTokens: message.usage?.input_tokens ?? null, outputTokens: message.usage?.output_tokens ?? null },
    };
  },

  isRetryable(err: unknown) {
    if (errProp(err, 'retryable') === false) return false;
    return !(
      err instanceof Anthropic.BadRequestError ||
      err instanceof Anthropic.AuthenticationError ||
      err instanceof Anthropic.PermissionDeniedError ||
      err instanceof Anthropic.NotFoundError
    );
  },
};

export default provider;
