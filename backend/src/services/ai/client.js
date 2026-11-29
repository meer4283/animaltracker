/**
 * AI provider router: Anthropic (Claude) and OpenAI behind one interface.
 *
 * - The caller may request a provider ('anthropic' | 'openai'); otherwise AI_PROVIDER is used.
 * - If the chosen provider fails with a retryable error (rate limit, outage) or declines,
 *   and AI_FALLBACK=true, the request is retried once on the other configured provider.
 * - Every result says which provider and model actually answered.
 */
const env = require('../../config/env');
const logger = require('../../lib/logger');
const { unavailable, badRequest } = require('../../lib/errors');
const anthropic = require('./providers/anthropic');
const openai = require('./providers/openai');

const PROVIDERS = { anthropic, openai };
const PROVIDER_KEYS = Object.keys(PROVIDERS);

const enabledKeys = () => PROVIDER_KEYS.filter((k) => PROVIDERS[k].isEnabled());
const isEnabled = () => enabledKeys().length > 0;

function defaultProvider() {
  const enabled = enabledKeys();
  if (enabled.includes(env.AI_PROVIDER)) return env.AI_PROVIDER;
  return enabled[0] || null;
}

function availableProviders() {
  return PROVIDER_KEYS.map((key) => ({
    key,
    name: PROVIDERS[key].name,
    model: PROVIDERS[key].model,
    enabled: PROVIDERS[key].isEnabled(),
    default: key === defaultProvider(),
  }));
}

/** Resolve which provider to use for a request, validating an explicit choice. */
function resolveProvider(requested) {
  if (!isEnabled()) throw unavailable('AI features are disabled: set ANTHROPIC_API_KEY and/or OPENAI_API_KEY on the server');
  if (!requested) return defaultProvider();
  if (!PROVIDERS[requested]) throw badRequest(`Unknown AI provider "${requested}"`);
  if (!PROVIDERS[requested].isEnabled()) {
    if (env.AI_FALLBACK) return defaultProvider();
    throw unavailable(`${PROVIDERS[requested].name} is not configured on the server`);
  }
  return requested;
}

const isRetryable = (err, providerKey = err.provider) =>
  PROVIDERS[providerKey] ? PROVIDERS[providerKey].isRetryable(err) : err.retryable !== false;

/**
 * complete(request, { provider }) -> { text, truncated, provider, model, usage, fellBack }
 * request: { system: [{type:'text', text, cache_control?}], messages, maxTokens, effort, format: {name, schema} }
 */
async function complete(request, { provider } = {}) {
  const primary = resolveProvider(provider);
  const secondary = env.AI_FALLBACK ? enabledKeys().find((k) => k !== primary) : null;

  try {
    return { ...(await PROVIDERS[primary].complete(request)), fellBack: false };
  } catch (err) {
    err.provider = primary;
    const canFallBack = secondary && (isRetryable(err, primary) || err.code === 'AI_REFUSAL');
    if (!canFallBack) throw err;
    logger.warn({ from: primary, to: secondary, err: err.message }, 'AI provider failed, falling back');
    try {
      return { ...(await PROVIDERS[secondary].complete(request)), fellBack: true };
    } catch (err2) {
      err2.provider = secondary;
      throw err2;
    }
  }
}

module.exports = { complete, isEnabled, isRetryable, availableProviders, resolveProvider, defaultProvider, PROVIDER_KEYS };
