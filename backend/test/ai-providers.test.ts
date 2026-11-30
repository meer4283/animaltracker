// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * Unit tests for the AI provider router (no network: provider calls are stubbed).
 *   node --import tsx --test test/ai-providers.test.ts
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import env from '../src/config/env';
import anthropic from '../src/services/ai/providers/anthropic';
import openai, { toResponsesInput } from '../src/services/ai/providers/openai';
import * as router from '../src/services/ai/client';

const originals = { a: anthropic.complete, o: openai.complete };
const REQ = { system: [{ type: 'text', text: 'sys' }], messages: [{ role: 'user', content: 'hi' }] };
const ok = (provider) => async () => ({ text: `from ${provider}`, provider, model: `${provider}-model`, usage: {} });

beforeEach(() => {
  env.ANTHROPIC_API_KEY = 'test-a';
  env.OPENAI_API_KEY = 'test-o';
  env.AI_PROVIDER = 'anthropic';
  env.AI_FALLBACK = true;
  anthropic.complete = originals.a;
  openai.complete = originals.o;
});

test('uses the default provider, or the one the caller asks for', async () => {
  anthropic.complete = ok('anthropic');
  openai.complete = ok('openai');
  assert.equal((await router.complete(REQ)).provider, 'anthropic');
  assert.equal((await router.complete(REQ, { provider: 'openai' })).provider, 'openai');
  env.AI_PROVIDER = 'openai';
  assert.equal((await router.complete(REQ)).provider, 'openai');
});

test('falls back to the other provider on a retryable failure', async () => {
  anthropic.complete = async () => {
    throw Object.assign(new Error('overloaded'), { retryable: true });
  };
  openai.complete = ok('openai');
  const res = await router.complete(REQ);
  assert.equal(res.provider, 'openai');
  assert.equal(res.fellBack, true);
});

test('falls back when a provider declines (refusal)', async () => {
  openai.complete = async () => {
    throw Object.assign(new Error('declined'), { code: 'AI_REFUSAL', retryable: false });
  };
  anthropic.complete = ok('anthropic');
  assert.equal((await router.complete(REQ, { provider: 'openai' })).provider, 'anthropic');
});

test('does not fall back on non-retryable errors or when fallback is off', async () => {
  anthropic.complete = async () => {
    throw Object.assign(new Error('bad request'), { retryable: false });
  };
  openai.complete = ok('openai');
  await assert.rejects(router.complete(REQ), /bad request/);

  env.AI_FALLBACK = false;
  anthropic.complete = async () => {
    throw Object.assign(new Error('overloaded'), { retryable: true });
  };
  await assert.rejects(router.complete(REQ), /overloaded/);
});

test('uses whichever provider is configured when only one key is set', async () => {
  env.ANTHROPIC_API_KEY = '';
  openai.complete = ok('openai');
  assert.equal(router.defaultProvider(), 'openai');
  assert.equal((await router.complete(REQ, { provider: 'anthropic' })).provider, 'openai');
  const list = router.availableProviders();
  assert.deepEqual(list.map((p) => [p.key, p.enabled]), [['anthropic', false], ['openai', true]]);

  env.OPENAI_API_KEY = '';
  assert.equal(router.isEnabled(), false);
  await assert.rejects(router.complete(REQ), (e) => e.status === 503);
});

test('converts the common request format to OpenAI Responses input', () => {
  const { instructions, input } = toResponsesInput({
    system: [{ type: 'text', text: 'You are a vet.' }, { type: 'text', text: '<animal_record>{}</animal_record>' }],
    messages: [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: [{ type: 'text', text: 'Hi!' }] },
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          { type: 'text', text: 'Assess this photo' },
        ],
      },
    ],
  });
  assert.equal(instructions, 'You are a vet.\n\n<animal_record>{}</animal_record>');
  assert.deepEqual(input[0], { role: 'user', content: 'Hello' });
  assert.deepEqual(input[1].content[0], { type: 'output_text', text: 'Hi!' });
  assert.deepEqual(input[2].content[0], { type: 'input_image', detail: 'auto', image_url: 'data:image/png;base64,AAAA' });
  assert.deepEqual(input[2].content[1], { type: 'input_text', text: 'Assess this photo' });
});
