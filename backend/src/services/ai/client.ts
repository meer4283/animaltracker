/**
 * AI provider router: Anthropic (Claude) and OpenAI behind one interface.
 *
 * - The caller may request a provider ('anthropic' | 'openai'); otherwise AI_PROVIDER is used.
 * - If the chosen provider fails with a retryable error (rate limit, outage) or declines,
 *   and AI_FALLBACK=true, the request is retried once on the other configured provider.
 * - Every result says which provider and model actually answered.
 */
import env from '../../config/env';
import logger from '../../lib/logger';
import { unavailable, badRequest, errMsg, errProp } from '../../lib/errors';
import type { AiProvider, AiRequest, AiResult, ProviderKey } from './types';
import anthropic from './providers/anthropic';
import openai from './providers/openai';

const PROVIDERS: Record<ProviderKey, AiProvider> = { anthropic, openai };
const PROVIDER_KEYS = ['anthropic', 'openai'] as const satisfies readonly ProviderKey[];

const enabledKeys = (): ProviderKey[] => PROVIDER_KEYS.filter((k) => PROVIDERS[k].isEnabled());
const isEnabled = () => enabledKeys().length > 0;

function defaultProvider(): ProviderKey | null {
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
function resolveProvider(requested?: string | null): ProviderKey {
  if (!isEnabled()) throw unavailable('AI features are disabled: set ANTHROPIC_API_KEY and/or OPENAI_API_KEY on the server');
  const fallback = defaultProvider() as ProviderKey; // isEnabled() => at least one
  if (!requested) return fallback;
  if (!(PROVIDER_KEYS as readonly string[]).includes(requested)) throw badRequest(`Unknown AI provider "${requested}"`);
  const key = requested as ProviderKey;
  if (!PROVIDERS[key].isEnabled()) {
    if (env.AI_FALLBACK) return fallback;
    throw unavailable(`${PROVIDERS[key].name} is not configured on the server`);
  }
  return key;
}

const isRetryable = (err: unknown, providerKey: string | undefined = errProp<string>(err, 'provider')) =>
  providerKey && providerKey in PROVIDERS ? PROVIDERS[providerKey as ProviderKey].isRetryable(err) : errProp(err, 'retryable') !== false;

/**
 * complete(request, { provider }) -> { text, truncated, provider, model, usage, fellBack }
 * request: { system: [{type:'text', text, cache_control?}], messages, maxTokens, effort, format: {name, schema} }
 */
/** Remember which provider raised an error (used by isRetryable / logs). */
function tagProvider(err: unknown, key: ProviderKey) {
  if (err && typeof err === 'object') (err as { provider?: string }).provider = key;
}

async function complete(request: AiRequest, { provider }: { provider?: string | null } = {}): Promise<AiResult & { fellBack: boolean }> {
  const primary = resolveProvider(provider);
  const secondary = env.AI_FALLBACK ? enabledKeys().find((k) => k !== primary) : null;

  try {
    return { ...(await PROVIDERS[primary].complete(request)), fellBack: false };
  } catch (err) {
    tagProvider(err, primary);
    const canFallBack = secondary && (isRetryable(err, primary) || errProp(err, 'code') === 'AI_REFUSAL');
    if (!canFallBack) throw err;
    logger.warn({ from: primary, to: secondary, err: errMsg(err) }, 'AI provider failed, falling back');
    try {
      return { ...(await PROVIDERS[secondary].complete(request)), fellBack: true };
    } catch (err2) {
      tagProvider(err2, secondary);
      throw err2;
    }
  }
}

export { complete, isEnabled, isRetryable, availableProviders, resolveProvider, defaultProvider, PROVIDER_KEYS };
