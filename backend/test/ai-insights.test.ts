// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * AI weather plan + animal brief with a stubbed provider (no network).
 * Needs the seeded database (uses the demo animal Bella).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

import env from '../src/config/env';
import anthropic from '../src/services/ai/providers/anthropic';
import { weatherPlan, animalBrief, WEATHER_PLAN_SCHEMA, BRIEF_SCHEMA } from '../src/services/ai/insights';
import { prisma } from '../src/lib/prisma';

env.ANTHROPIC_API_KEY = 'test-a';
env.OPENAI_API_KEY = '';
env.AI_PROVIDER = 'anthropic';
after(() => prisma.$disconnect());

/** Strict structured outputs: every object closed and every property required. */
function assertStrict(schema, path = '$') {
  if (schema.type === 'object') {
    assert.equal(schema.additionalProperties, false, `${path} must be closed`);
    assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort(), `${path} must require all keys`);
    for (const [k, v] of Object.entries(schema.properties)) assertStrict(v, `${path}.${k}`);
  }
  if (schema.type === 'array') assertStrict(schema.items, `${path}[]`);
}

test('schemas are valid for strict structured outputs (Anthropic + OpenAI)', () => {
  assertStrict(WEATHER_PLAN_SCHEMA);
  assertStrict(BRIEF_SCHEMA);
});

test('weather plan sends the forecast and parses the JSON plan', async () => {
  let seen;
  anthropic.complete = async (req) => {
    seen = req;
    return { text: JSON.stringify({ headline: 'Hot week', riskLevel: 'HIGH', todaySchedule: [{ time: '05:30-07:00', action: 'Feed and milk' }], days: [], animals: [{ name: 'Raja', why: 'buffalo', action: 'shower twice' }], feedAndWater: [], shelter: [], callVetIf: [] }), provider: 'anthropic', model: 'm', usage: {} };
  };
  const weather = {
    location: { name: 'Lahore' },
    days: [{ date: '2026-07-01', condition: 'Clear sky', tempMin: 29, tempMax: 41, feelsMin: 30, feelsMax: 45, thiMax: 88, nightThiMin: 80, precipMm: 0, precipProb: 0, windMax: 10, gustMax: 20, uvMax: 10, heat: 'SEVERE', cold: 'NONE', sunrise: '2026-07-01T05:01', sunset: '2026-07-01T19:10' }],
    species: [{ species: 'BUFFALO', count: 1 }],
    watch: [{ name: 'Raja', reasons: ['buffaloes are heat sensitive'] }],
    advice: [{ kind: 'HEAT', level: 'SEVERE', detail: 'buffaloes on Wed' }],
  };
  const res = await weatherPlan({ weather, animals: [{ name: 'Raja', species: 'BUFFALO' }], provider: 'anthropic' });
  assert.equal(res.plan.riskLevel, 'HIGH');
  assert.equal(seen.format.name, 'weather_care_plan');
  assert.match(seen.messages[0].content, /"thiMax":88/);
  assert.match(seen.messages[0].content, /"sunrise":"05:01"/);
});

test('animal brief uses the caretaker persona, the record and the weather', async () => {
  const bella = await prisma.animal.findFirst({ where: { name: 'Bella' } });
  let seen;
  anthropic.complete = async (req) => {
    seen = req;
    return { text: JSON.stringify({ status: 'ACTION', headline: 'Bella needs her dose', summary: 's', priorities: [], todayActions: [], weatherNote: '', watchFor: [], suggestedQuestions: ['How is Bella?'] }), provider: 'anthropic', model: 'm', usage: {} };
  };
  const res = await animalBrief({ animalId: bella.id, weatherNote: { location: 'Lahore', days: [] }, ruleBrief: { priorities: [{ title: 'missed dose' }] }, provider: 'anthropic' });
  assert.equal(res.brief.status, 'ACTION');
  assert.match(seen.system[0].text, /dedicated care assistant for one specific animal/);
  assert.match(seen.system[1].text, /"name":"Bella"/);
  assert.match(seen.system[2].text, /Lahore/);
  assert.equal(seen.format.name, 'animal_daily_brief');

  anthropic.complete = async () => ({ text: 'not json', provider: 'anthropic', model: 'm', usage: {} });
  await assert.rejects(() => animalBrief({ animalId: bella.id, weatherNote: null, ruleBrief: { priorities: [] }, provider: 'anthropic' }), /invalid brief/);
});
