const Anthropic = require('@anthropic-ai/sdk');
const env = require('../../config/env');
const { unavailable, AppError } = require('../../lib/errors');

let client = null;
const isEnabled = () => Boolean(env.ANTHROPIC_API_KEY);

function getClient() {
  if (!isEnabled()) throw unavailable('AI features are disabled: set ANTHROPIC_API_KEY on the server');
  if (!client) client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 });
  return client;
}

// Models that accept the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5']);

/**
 * Single entry point for Claude calls.
 * - Streams and waits for the final message (avoids HTTP timeouts on long answers).
 * - Enables server-side refusal fallback on models that support it.
 * - Returns concatenated text plus usage. Throws AppError on refusal / truncation.
 */
async function complete({ system, messages, maxTokens = 16000, effort = 'medium', format }) {
  const anthropic = getClient();
  const useFallback = FALLBACK_MODELS.has(env.AI_MODEL);
  const params = {
    model: env.AI_MODEL,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort, ...(format && { format }) },
    ...(useFallback && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
  };
  const stream = useFallback ? anthropic.beta.messages.stream(params) : anthropic.messages.stream(params);
  const message = await stream.finalMessage();

  if (message.stop_reason === 'refusal') {
    const err = new AppError(422, 'The AI assistant declined to answer this request. Please rephrase or consult a veterinarian.', 'AI_REFUSAL');
    err.retryable = false;
    throw err;
  }
  const text = message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  if (!text) {
    throw new AppError(502, 'The AI assistant returned an empty response', 'AI_EMPTY');
  }
  return {
    text,
    truncated: message.stop_reason === 'max_tokens',
    model: message.model,
    usage: { inputTokens: message.usage?.input_tokens ?? null, outputTokens: message.usage?.output_tokens ?? null },
  };
}

/** Map SDK errors to retryable / non-retryable for the queue worker. */
function isRetryable(err) {
  if (err.retryable === false) return false;
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError || err instanceof Anthropic.NotFoundError) {
    return false;
  }
  return true; // 429, 5xx, connection errors
}

module.exports = { complete, isEnabled, isRetryable, Anthropic };
