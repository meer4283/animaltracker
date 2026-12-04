/**
 * Smart daily routine: suggests alarm times (morning feed, evening feed,
 * water checks, milking, egg collection, birth watch, lock-up) from what is on
 * the farm, today's sunrise/sunset and the heat or cold forecast. The AI
 * expert, when configured, refines the rule-based plan using the farm's
 * knowledge base (e.g. "split the concentrate into two meals").
 *
 * Times are local to the farm (Open-Meteo timezone, else the phone's).
 */
import type { Species } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { fetchForecast } from './weather/openMeteo';
import { herdAnimals, locationOf } from './weather';
import { summarizeDays, speciesDayRisk, rank, type DaySummary, type StressLevel } from './weather/livestock';
import { complete, isEnabled } from './ai/client';
import { systemPromptFor } from './ai/experts';
import { replyLanguageRule } from './ai/languages';
import { knowledgeContext } from './knowledge';

const DAY = 86400000;
const RUMINANTS: Species[] = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL'];
const GRAZERS: Species[] = [...RUMINANTS, 'HORSE', 'DONKEY'];
const DAIRY: Species[] = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL'];
const SMALL: Species[] = ['GOAT', 'SHEEP', 'POULTRY', 'RABBIT'];

export type RoutineCategory = 'FEED' | 'WATER' | 'MILK' | 'EGGS' | 'CHECK' | 'HEALTH' | 'SECURE';
export type RoutineSuggestion = {
  key: string;
  title: string;
  message: string;
  /** Local farm time, HH:MM (24h). */
  time: string;
  /** 1 = every day, 7 = every week. */
  repeatDays: number;
  category: RoutineCategory;
  priority: 'HIGH' | 'NORMAL';
  /** Why this time: shown under the suggestion. */
  why: string;
  /** Set when the user already has this alarm. */
  reminderId?: number | null;
  currentTime?: string | null;
  /** The accepted alarm is 20+ minutes off today's best time (e.g. sunrise moved). */
  outdated?: boolean;
};

// ---------------------------------------------------------------- time helpers
const pad = (n: number) => String(n).padStart(2, '0');
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Minutes after midnight → HH:MM, rounded to 15 minutes and kept within the day. */
const toHHMM = (min: number, round = 15) => {
  const m = Math.max(0, Math.min(23 * 60 + 45, Math.round(min / round) * round));
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};
const validTz = (tz?: string | null) => {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
};

function localParts(tz: string, at: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}
const offsetMin = (tz: string, at: Date) => {
  const p = localParts(tz, at);
  return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(at.getTime() / 1000) * 1000) / 60000;
};
/** A wall-clock time in a timezone → the UTC instant. */
function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const off = offsetMin(tz, new Date(guess));
  let t = guess - off * 60000;
  const off2 = offsetMin(tz, new Date(t));
  if (off2 !== off) t = guess - off2 * 60000;
  return new Date(t);
}
/** Next time the clock in `tz` shows HH:MM (today if still ahead, else tomorrow). */
export function nextAt(hhmm: string, tz: string, now = new Date()) {
  const [h, mi] = [Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))];
  for (let add = 0; add < 3; add++) {
    const p = localParts(tz, new Date(now.getTime() + add * DAY));
    const at = zonedToUtc(p.y, p.m, p.d, h, mi, tz);
    if (at.getTime() > now.getTime() + 60000) return at;
  }
  return new Date(now.getTime() + DAY);
}
/** HH:MM shown by the clock in `tz` at an instant. */
export const localHHMM = (at: Date, tz: string) => {
  const p = localParts(tz, at);
  return `${pad(p.h)}:${pad(p.mi)}`;
};

// ---------------------------------------------------------------- farm facts
async function farmFacts(ownerId: number, deviceTz?: string | null) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
  const location = locationOf(owner);
  const [animals, flocks, milking] = await Promise.all([
    herdAnimals(ownerId),
    prisma.flock.findMany({ where: { ownerId, status: 'ACTIVE' }, select: { id: true, name: true, species: true, purpose: true, currentCount: true } }),
    // Females that gave birth in the last 10 months: likely in milk.
    prisma.animal.findMany({
      where: {
        ownerId,
        status: 'ACTIVE',
        gender: 'FEMALE',
        species: { in: DAIRY },
        reproduction: { some: { eventType: 'BIRTH', eventDate: { gte: new Date(Date.now() - 300 * DAY) } } },
      },
      select: { id: true, name: true, species: true },
    }),
  ]);
  let days: DaySummary[] = [];
  let tz = validTz(deviceTz) || 'UTC';
  if (location) {
    try {
      const forecast = await fetchForecast(location.latitude, location.longitude);
      days = summarizeDays(forecast);
      tz = validTz(forecast.timezone) || tz;
    } catch {
      /* weather is optional: fall back to default hours */
    }
  }
  return { owner, location, animals, flocks, milking, days, tz };
}
type Facts = Awaited<ReturnType<typeof farmFacts>>;

const worst = (levels: StressLevel[]) => levels.reduce<StressLevel>((a, b) => (rank(b) > rank(a) ? b : a), 'NONE');

// ---------------------------------------------------------------- rules
function ruleSuggestions(f: Facts): { items: RoutineSuggestion[]; summary: string } {
  const today = f.days[0];
  const sunrise = today?.sunrise ? toMin(today.sunrise.slice(11, 16)) : 6 * 60;
  const sunset = today?.sunset ? toMin(today.sunset.slice(11, 16)) : 18 * 60;
  const sunTxt = today?.sunrise ? `sunrise ${today.sunrise.slice(11, 16)}` : 'no farm location set, so 6:00 sunrise is assumed';
  const sunsetTxt = today?.sunset ? `sunset ${today.sunset.slice(11, 16)}` : 'assumed 18:00 sunset';

  const species = new Set<Species>([...f.animals.map((a) => a.species), ...f.flocks.map((fl) => fl.species)]);
  const has = (list: Species[]) => list.some((s) => species.has(s));
  const young = f.animals.filter((a) => a.dateOfBirth && Date.now() - new Date(a.dateOfBirth).getTime() < 90 * DAY);
  // Today and tomorrow: plan for the harder of the two.
  const next2 = f.days.slice(0, 2);
  const allSpecies = [...species];
  const heat = worst(next2.flatMap((d) => allSpecies.map((s) => speciesDayRisk(d, s).heat)));
  // Young stock feel cold sooner, but only for their own species.
  const cold = worst(next2.flatMap((d) => allSpecies.map((s) => speciesDayRisk(d, s, { young: young.some((a) => a.species === s) }).cold)));
  const hot = rank(heat) >= rank('MILD');
  const veryHot = rank(heat) >= rank('MODERATE');
  const chilly = rank(cold) >= rank('MILD');
  const tempTxt = today ? `${today.tempMin}–${today.tempMax}°C, feels up to ${today.feelsMax}°C` : '';

  const items: RoutineSuggestion[] = [];
  const add = (s: Omit<RoutineSuggestion, 'priority' | 'repeatDays'> & Partial<Pick<RoutineSuggestion, 'priority' | 'repeatDays'>>) =>
    items.push({ priority: 'NORMAL', repeatDays: 1, ...s });

  const grazers = f.animals.filter((a) => GRAZERS.includes(a.species));
  if (grazers.length || f.flocks.length) {
    // Feed in the cool of the morning when it's hot; wait for the sun when it's cold.
    const offset = veryHot ? 0 : hot ? 15 : chilly ? 60 : 30;
    const time = toHHMM(sunrise + offset);
    const who = [grazers.length ? `${grazers.length} animal${grazers.length > 1 ? 's' : ''}` : null, f.flocks.length ? `${f.flocks.length} flock${f.flocks.length > 1 ? 's' : ''}` : null]
      .filter(Boolean)
      .join(' and ');
    add({
      key: 'morning-feed',
      title: '🌅 Morning feed',
      category: 'FEED',
      priority: 'HIGH',
      time,
      message: veryHot
        ? 'Feed now while it is cool. Give the larger share of roughage in the evening; fresh water in every trough.'
        : chilly
          ? 'Feed after the sun is up. Offer lukewarm water, extra dry roughage helps them stay warm.'
          : 'Morning ration and fresh water. Check every animal eats and drinks.',
      why: veryHot
        ? `Heat stress (${heat.toLowerCase()}) is forecast (${tempTxt}): feeding right at ${sunTxt} keeps digestion heat out of the hottest hours. ${who}.`
        : chilly
          ? `Cold (${cold.toLowerCase()}) is forecast (${tempTxt}): an hour after ${sunTxt} the yard is warmer. ${who}.`
          : `30 minutes after ${sunTxt}. ${who}.`,
    });
    add({
      key: 'evening-feed',
      title: '🌇 Evening feed',
      category: 'FEED',
      time: toHHMM(sunset - (veryHot ? 30 : 60)),
      message: veryHot ? 'Main roughage meal now that it is cooler. Top up water.' : 'Evening ration and water before dark.',
      why: `${veryHot ? '30' : '60'} minutes before ${sunsetTxt}${veryHot ? ': animals eat more once the heat breaks' : ', so feeding is done in daylight'}.`,
    });
  }

  if (hot && f.days.length) {
    add({
      key: 'midday-water',
      title: '💧 Midday water & shade check',
      category: 'WATER',
      priority: veryHot ? 'HIGH' : 'NORMAL',
      time: '13:00',
      message: 'Refill and clean troughs, check shade and look for panting or drooling animals.',
      why: `Hottest part of the day; heat stress is ${heat.toLowerCase()} (${tempTxt}). Remove this once it cools down.`,
    });
  }

  if (f.milking.length) {
    const names = f.milking.slice(0, 3).map((a) => a.name).join(', ') + (f.milking.length > 3 ? ` +${f.milking.length - 3}` : '');
    add({
      key: 'morning-milking',
      title: '🥛 Morning milking',
      category: 'MILK',
      priority: 'HIGH',
      time: toHHMM(sunrise + (veryHot ? 0 : 15) - 15),
      message: `Milk ${names}. Clean teats, strip the first squirts, check for mastitis.`,
      why: `${f.milking.length} in milk (birth in the last 10 months). Just before the morning feed; keep the same time every day.`,
    });
    add({
      key: 'evening-milking',
      title: '🥛 Evening milking',
      category: 'MILK',
      time: toHHMM(sunset - (veryHot ? 45 : 75)),
      message: `Milk ${names}.`,
      why: 'About 12 hours after the morning milking.',
    });
  }

  const layers = f.flocks.filter((fl) => fl.purpose === 'LAYERS' || fl.purpose === 'MIXED' || fl.purpose === 'BREEDERS');
  if (layers.length) {
    add({
      key: 'eggs-morning',
      title: '🥚 Collect eggs',
      category: 'EGGS',
      time: veryHot ? '10:00' : '10:30',
      message: `Collect eggs from ${layers.map((l) => l.name).join(', ')} and log them in the flock.`,
      why: `Most hens lay in the morning; collecting ${veryHot ? 'early in hot weather keeps eggs fresh' : 'twice a day keeps eggs clean and stops broodiness'}.`,
    });
    add({
      key: 'eggs-afternoon',
      title: '🥚 Second egg collection',
      category: 'EGGS',
      time: toHHMM(Math.min(16 * 60, sunset - 75)),
      message: 'Collect the late eggs and check water and feeders.',
      why: 'Catches the afternoon layers before evening lock-up.',
    });
  }

  const due = f.animals.filter((a) => a.dueInDays != null && a.dueInDays <= 7);
  if (due.length) {
    add({
      key: 'birth-watch',
      title: '🍼 Birth watch',
      category: 'CHECK',
      priority: 'HIGH',
      time: '22:00',
      message: `Night check on ${due.map((a) => `${a.name} (due in ${a.dueInDays} d)`).join(', ')}: restlessness, discharge, udder filling.`,
      why: 'Due within 7 days. Many births start at night; a late check catches problems early.',
    });
  }

  if (young.length) {
    add({
      key: 'young-stock',
      title: '🐐 Young stock check',
      category: 'FEED',
      time: '12:00',
      message: `Check ${young.length} young animal${young.length > 1 ? 's' : ''} suckled or got their milk/creep feed, and look for diarrhoea.`,
      why: `Under 3 months old${chilly ? ' and cold is forecast: young stock chill fastest' : ''}.`,
    });
  }

  if (f.animals.some((a) => a.sick || a.onTreatment)) {
    const n = f.animals.filter((a) => a.sick || a.onTreatment).length;
    add({
      key: 'health-round',
      title: '🩺 Health round',
      category: 'HEALTH',
      time: toHHMM(sunset - 90),
      message: `Check the ${n} animal${n > 1 ? 's that are' : ' that is'} sick or on treatment: appetite, temperature, dung.`,
      why: 'Daylight check before night; medicine doses have their own alarms.',
    });
  }

  if (has(SMALL)) {
    add({
      key: 'lock-up',
      title: '🔒 Evening lock-up',
      category: 'SECURE',
      time: toHHMM(sunset + 15),
      message: 'Count the animals, close the shed and coop against predators.',
      why: `15 minutes after ${sunsetTxt}: predators move at dusk.`,
    });
  }

  if (f.animals.length) {
    add({
      key: 'weekly-weigh',
      title: '⚖️ Weekly weigh-in',
      category: 'CHECK',
      repeatDays: 7,
      time: toHHMM(sunrise + 15),
      message: 'Weigh or tape-measure the animals before feeding and log it.',
      why: 'Same day and time each week, before the morning feed, gives comparable weights.',
    });
  }

  items.sort((a, b) => toMin(a.time) - toMin(b.time));
  const summary = !items.length
    ? 'Add animals or a flock and the app will suggest a daily routine.'
    : today
      ? `Planned for ${today.date}: ${sunTxt}, ${sunsetTxt}, ${tempTxt}.${veryHot ? ' Hot: feeding moved to the cool hours.' : chilly ? ' Cold: morning feed waits for the sun.' : ''}`
      : 'Set the farm location in Weather to plan around sunrise, sunset and heat.';
  return { items, summary };
}

// ---------------------------------------------------------------- AI refinement
const ROUTINE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'items'],
  properties: {
    summary: { type: 'string', description: 'one or two sentences: why today’s routine looks like this' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'title', 'message', 'time', 'why', 'category', 'repeatDays', 'priority'],
        properties: {
          key: { type: 'string', description: 'keep the key of a rule suggestion you adjust; new items use a short kebab-case key' },
          title: { type: 'string' },
          message: { type: 'string', description: 'what the alarm tells the caretaker to do, max 160 characters' },
          time: { type: 'string', description: 'HH:MM, 24h, local farm time' },
          why: { type: 'string', description: 'one sentence: why this time, citing weather, animals or the guide' },
          category: { type: 'string', enum: ['FEED', 'WATER', 'MILK', 'EGGS', 'CHECK', 'HEALTH', 'SECURE'] },
          repeatDays: { type: 'integer', enum: [1, 7] },
          priority: { type: 'string', enum: ['HIGH', 'NORMAL'] },
        },
      },
    },
  },
};

async function refineWithAi(f: Facts, base: { items: RoutineSuggestion[]; summary: string }, language?: string | null) {
  const speciesList = [...new Set([...f.animals.map((a) => a.species), ...f.flocks.map((fl) => fl.species)])];
  const kb = await knowledgeContext(
    `daily feeding schedule times morning evening feed concentrate roughage water ${speciesList.join(' ').toLowerCase()}`,
    { ownerIds: [f.owner.id], species: speciesList.length === 1 ? speciesList[0] : null },
  ).catch(() => null);
  const input = {
    timezone: f.tz,
    weather: f.days.slice(0, 2).map((d) => ({ date: d.date, sunrise: d.sunrise, sunset: d.sunset, tempC: `${d.tempMin}..${d.tempMax}`, feelsC: `${d.feelsMin}..${d.feelsMax}`, thiMax: d.thiMax, rainMm: d.precipMm, windKmh: d.windMax, condition: d.condition })),
    animals: f.animals.slice(0, 60).map((a) => ({ name: a.name, species: a.species, ageDays: a.dateOfBirth ? Math.round((Date.now() - new Date(a.dateOfBirth).getTime()) / DAY) : null, dueInDays: a.dueInDays, sick: a.sick, onTreatment: a.onTreatment })),
    inMilk: f.milking.map((a) => a.name),
    flocks: f.flocks,
    ruleSuggestions: base.items.map(({ key, title, time, repeatDays, category, priority, message, why }) => ({ key, title, time, repeatDays, category, priority, message, why })),
  };
  const result = await complete({
    system: [
      { type: 'text', text: systemPromptFor('CARETAKER'), cache_control: { type: 'ephemeral' } },
      {
        type: 'text',
        text:
          'You set the daily alarm routine for a livestock farm. The app computed rule-based alarm times from sunrise, sunset and heat/cold stress. ' +
          'Review them: keep good ones, adjust times or wording where the species, weather or the farm guide call for it, drop ones that do not fit, and add at most 3 missing ones (e.g. a split concentrate meal, a mineral/salt check). ' +
          'Feeding in heat belongs in the cool hours; ruminants need consistent times; milking about 12 hours apart. Keep 3-10 alarms. Never schedule two alarms within 15 minutes unless they are the same task.',
      },
      ...(kb ? [{ type: 'text' as const, text: kb.text }] : []),
      { type: 'text', text: replyLanguageRule(language) },
    ],
    messages: [{ role: 'user', content: `Farm (JSON):\n<farm>\n${JSON.stringify(input)}\n</farm>\n\nReturn the improved routine as JSON matching the schema.` }],
    maxTokens: 4000,
    effort: 'low',
    format: { name: 'daily_routine', schema: ROUTINE_SCHEMA },
  });
  const parsed = JSON.parse(result.text) as { summary: string; items: RoutineSuggestion[] };
  const items = (parsed.items || [])
    .filter((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) && s.title && s.key)
    .slice(0, 12)
    .map((s) => ({
      key: s.key.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60),
      title: s.title.slice(0, 120),
      message: (s.message || '').slice(0, 400),
      time: s.time,
      why: (s.why || '').slice(0, 300),
      category: s.category,
      repeatDays: s.repeatDays === 7 ? 7 : 1,
      priority: s.priority === 'HIGH' ? ('HIGH' as const) : ('NORMAL' as const),
    }));
  if (!items.length) throw new Error('empty routine');
  items.sort((a, b) => toMin(a.time) - toMin(b.time));
  return { items, summary: parsed.summary || base.summary, provider: result.provider, sources: kb?.sources ?? [] };
}

// ---------------------------------------------------------------- public API
const aiCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof refineWithAi>> }>();

/** Suggested routine for a herd, marked with the alarms this user already has. */
export async function routineSuggestions(opts: { userId: number; ownerId: number; deviceTz?: string | null; useAi?: boolean; language?: string | null }) {
  const facts = await farmFacts(opts.ownerId, opts.deviceTz);
  const base = ruleSuggestions(facts);
  let plan: { items: RoutineSuggestion[]; summary: string } = base;
  let ai: { used: boolean; provider?: string; error?: string } = { used: false };
  let sources: unknown[] = [];

  if (opts.useAi !== false && isEnabled() && base.items.length) {
    // One AI plan per farm, day and language: sunrise and herd change slowly.
    const key = `${opts.ownerId}:${facts.days[0]?.date || 'na'}:${opts.language || 'en'}:${base.items.map((i) => i.key + i.time).join(',')}`;
    try {
      const hit = aiCache.get(key);
      const value = hit && Date.now() - hit.at < 6 * 3600000 ? hit.value : await refineWithAi(facts, base, opts.language);
      aiCache.set(key, { at: Date.now(), value });
      plan = value;
      sources = value.sources;
      ai = { used: true, provider: value.provider };
    } catch (err) {
      ai = { used: false, error: (err as Error).message };
    }
  }

  const existing = await prisma.reminder.findMany({
    where: { userId: opts.userId, source: 'ROUTINE', status: 'PENDING', routineKey: { not: null } },
    orderBy: { dueAt: 'asc' },
  });
  const byKey = new Map(existing.map((r) => [r.routineKey!, r]));
  const items = plan.items.map((s) => {
    const r = byKey.get(s.key);
    if (!r) return { ...s, reminderId: null, currentTime: null, outdated: false };
    const currentTime = localHHMM(r.dueAt, facts.tz);
    const diff = Math.abs(toMin(currentTime) - toMin(s.time));
    return { ...s, reminderId: r.id, currentTime, outdated: Math.min(diff, 1440 - diff) >= 20 };
  });
  return {
    timezone: facts.tz,
    location: facts.location?.name ?? null,
    summary: plan.summary,
    ai,
    sources,
    items,
    // Routine alarms whose suggestion no longer applies (e.g. no more layers).
    extra: existing.filter((r) => !items.some((i) => i.key === r.routineKey)).map((r) => ({ reminderId: r.id, key: r.routineKey, title: r.title, time: localHHMM(r.dueAt, facts.tz) })),
  };
}

/** Create or move the user's routine alarms. */
export async function acceptRoutine(userId: number, tz: string, items: Pick<RoutineSuggestion, 'key' | 'title' | 'message' | 'time' | 'repeatDays'>[]) {
  const zone = validTz(tz) || 'UTC';
  const saved = [];
  for (const s of items) {
    const dueAt = nextAt(s.time, zone);
    const data = { title: s.title, message: s.message || null, dueAt, repeatDays: s.repeatDays, type: 'CUSTOM' as const, source: 'ROUTINE' as const, routineKey: s.key };
    const existing = await prisma.reminder.findFirst({ where: { userId, source: 'ROUTINE', routineKey: s.key, status: 'PENDING' } });
    saved.push(existing ? await prisma.reminder.update({ where: { id: existing.id }, data }) : await prisma.reminder.create({ data: { ...data, userId } }));
  }
  return saved;
}

export { ruleSuggestions as _ruleSuggestions, toHHMM as _toHHMM };
