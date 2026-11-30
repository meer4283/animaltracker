/**
 * Structured AI outputs cached once per day:
 *  - weatherPlan(ownerId): a care plan for the herd from the 7-day forecast
 *  - animalBrief(animalId): a daily brief for one animal (the per-animal assistant)
 * Each returns parsed JSON; the caller stores it in ai_insights.
 */
import { complete } from './client';
import { systemPromptFor } from './experts';
import { buildAnimalContext, contextToText } from './context';
import { AppError } from '../../lib/errors';
import type { AiResult } from './types';
import type { AnimalWeatherNote, HerdWeatherWithForecast } from '../weather';
import type { HerdAnimal } from '../weather/livestock';
import type { BriefPriority } from '../animalBrief';
import { replyLanguageRule } from './languages';

type JsonSchema = Record<string, unknown>;

const str: JsonSchema = { type: 'string' };
const arr = (items: JsonSchema): JsonSchema => ({ type: 'array', items });
const obj = (properties: Record<string, JsonSchema>): JsonSchema => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

const WEATHER_PLAN_SCHEMA = obj({
  headline: { type: 'string', description: 'one sentence for the farmer' },
  riskLevel: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
  todaySchedule: arr(obj({ time: { type: 'string', description: 'e.g. "05:30-07:00"' }, action: str })),
  days: arr(obj({ date: { type: 'string', description: 'YYYY-MM-DD' }, focus: str, actions: arr(str) })),
  animals: arr(obj({ name: str, why: str, action: str })),
  feedAndWater: arr(str),
  shelter: arr(str),
  callVetIf: arr(str),
});

const BRIEF_SCHEMA = obj({
  status: { type: 'string', enum: ['GOOD', 'WATCH', 'ACTION'] },
  headline: { type: 'string', description: 'one friendly sentence about how the animal is doing today' },
  summary: { type: 'string', description: '2-3 sentences' },
  priorities: arr(obj({ title: str, detail: str, level: { type: 'string', enum: ['INFO', 'WATCH', 'ACTION'] } })),
  todayActions: arr(str),
  weatherNote: { type: 'string', description: 'how today/tomorrow weather affects this animal; empty string if no weather data' },
  watchFor: arr(str),
  suggestedQuestions: arr(str),
});

function parse<T>(result: AiResult, what: string): T {
  try {
    return JSON.parse(result.text) as T;
  } catch {
    throw new AppError(502, `AI returned an invalid ${what}`);
  }
}

export type WeatherPlan = {
  headline: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  todaySchedule: { time: string; action: string }[];
  days: { date: string; focus: string; actions: string[] }[];
  animals: { name: string; why: string; action: string }[];
  feedAndWater: string[];
  shelter: string[];
  callVetIf: string[];
};
export type AiBrief = {
  status: 'GOOD' | 'WATCH' | 'ACTION';
  headline: string;
  summary: string;
  priorities: { title: string; detail: string; level: 'INFO' | 'WATCH' | 'ACTION' }[];
  todayActions: string[];
  weatherNote: string;
  watchFor: string[];
  suggestedQuestions: string[];
};

async function weatherPlan({ weather, animals, provider, language }: { weather: HerdWeatherWithForecast; animals: HerdAnimal[]; provider?: string | null; language?: string | null }) {
  const input = {
    location: weather.location?.name,
    today: weather.days[0]?.date,
    forecast: weather.days.map((d) => ({
      date: d.date,
      condition: d.condition,
      tempC: [d.tempMin, d.tempMax],
      feelsLikeC: [d.feelsMin, d.feelsMax],
      thiMax: d.thiMax,
      nightThiMin: d.nightThiMin,
      rainMm: d.precipMm,
      rainChance: d.precipProb,
      windKmh: d.windMax,
      gustKmh: d.gustMax,
      uv: d.uvMax,
      heatStress: d.heat,
      coldStress: d.cold,
      sunrise: d.sunrise?.slice(11),
      sunset: d.sunset?.slice(11),
    })),
    herd: weather.species,
    animalsNeedingAttention: weather.watch,
    animals: animals.map((a) => ({ name: a.name, species: a.species, ageDays: a.dateOfBirth ? Math.round((Date.now() - new Date(a.dateOfBirth).getTime()) / 86400000) : null, dueInDays: a.dueInDays, sick: a.sick, onTreatment: a.onTreatment })).slice(0, 60),
    ruleBasedAdvice: weather.advice.map((x) => ({ kind: x.kind, level: x.level, detail: x.detail })),
  };
  const result = await complete(
    {
      system: [
        { type: 'text', text: systemPromptFor('GENERAL_VET'), cache_control: { type: 'ephemeral' } },
        {
          type: 'text',
          text: 'You plan livestock care around the weather. Heat stress uses THI (temperature-humidity index: 72+ stress for cattle, lower for buffaloes) or feels-like temperature for other species; cold stress uses the feels-like minimum incl. wind. Use the sunrise/sunset times to schedule work in the cool hours. Be specific to the species in this herd.',
        },
        { type: 'text', text: replyLanguageRule(language) },
      ],
      messages: [
        {
          role: 'user',
          content: `Farm weather and herd (JSON):\n<farm>\n${JSON.stringify(input)}\n</farm>\n\nWrite a practical care plan for the next 3 days: a time-based schedule for today, a focus and actions per day, specific animals to watch, feed and water changes, shelter changes, and when to call a vet. Return JSON matching the schema.`,
        },
      ],
      maxTokens: 8000,
      effort: 'medium',
      format: { name: 'weather_care_plan', schema: WEATHER_PLAN_SCHEMA },
    },
    { provider },
  );
  return { plan: parse<WeatherPlan>(result, 'plan'), provider: result.provider, model: result.model };
}

async function animalBrief({ animalId, weatherNote, ruleBrief, provider, language }: {
  animalId: number;
  weatherNote: AnimalWeatherNote | null;
  ruleBrief: { priorities: Pick<BriefPriority, 'title' | 'detail' | 'level'>[] };
  provider?: string | null;
  language?: string | null;
}) {
  const snapshot = await buildAnimalContext(animalId);
  if (!snapshot) throw new AppError(404, 'Animal not found');
  const result = await complete(
    {
      system: [
        { type: 'text', text: systemPromptFor('CARETAKER'), cache_control: { type: 'ephemeral' } },
        { type: 'text', text: contextToText(snapshot) },
        { type: 'text', text: weatherNote ? `Local weather for this animal (next 3 days):\n${JSON.stringify(weatherNote)}` : 'No weather data: the farm location is not set.' },
        { type: 'text', text: replyLanguageRule(language) },
      ],
      messages: [
        {
          role: 'user',
          content: `Write today's brief for ${snapshot.animal.name}. Signals the app already computed (verify against the record):\n${JSON.stringify(ruleBrief.priorities)}\n\nInclude 3-5 suggested questions the owner might want to ask you next, phrased in the owner's voice and specific to this animal. Return JSON matching the schema.`,
        },
      ],
      maxTokens: 6000,
      effort: 'medium',
      format: { name: 'animal_daily_brief', schema: BRIEF_SCHEMA },
    },
    { provider },
  );
  return { brief: parse<AiBrief>(result, 'brief'), provider: result.provider, model: result.model };
}

export { weatherPlan, animalBrief, WEATHER_PLAN_SCHEMA, BRIEF_SCHEMA };
