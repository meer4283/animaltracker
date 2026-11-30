/**
 * Livestock weather rules (pure functions, no I/O - unit tested).
 *
 * Heat: ruminants and camels use the Temperature-Humidity Index
 *   THI = (1.8T + 32) - (0.55 - 0.0055 RH) x (1.8T - 26)       (T in C, RH in %)
 * evaluated hour by hour (classic bands: 72 stress onset, 78/84/90 for cattle;
 * buffaloes are more sensitive); other species use the feels-like temperature.
 * Cold: feels-like minimum (includes wind chill). Animals under 3 months
 * feel cold ~8 C sooner. Thresholds are practical field values compiled from
 * extension-service guidance; they are guides, not diagnoses.
 */

import type { Species } from '@prisma/client';

const LEVELS = ['NONE', 'MILD', 'MODERATE', 'SEVERE', 'EMERGENCY'] as const;
export type StressLevel = (typeof LEVELS)[number];
const rank = (l: StressLevel) => LEVELS.indexOf(l);
const maxLevel = (...ls: StressLevel[]): StressLevel => ls.reduce<StressLevel>((a, b) => (rank(b) > rank(a) ? b : a), 'NONE');
const bump = (l: StressLevel): StressLevel => LEVELS[Math.min(LEVELS.length - 1, rank(l) + 1)];

type Bands = [number, number, number, number];
type SpeciesRule = { label: string; heatBy: 'THI' | 'FEELS'; heat: Bands; cold: Bands; heatSensitive?: boolean };

/** Raw Open-Meteo forecast (only the fields we request). */
export type Forecast = {
  timezone?: string;
  current?: Record<string, number | string | undefined>;
  hourly?: Partial<Record<'time', string[]> & Record<string, (number | null)[]>>;
  daily?: Partial<Record<'time' | 'sunrise' | 'sunset', string[]> & Record<string, (number | null)[]>>;
};
export type DaySummary = ReturnType<typeof summarizeDays>[number];
export type DayRisk = DaySummary & {
  heat: StressLevel;
  cold: StressLevel;
  level: StressLevel;
  rain: boolean;
  wind: boolean;
  heatSpecies: { species: Species; level: StressLevel }[];
  coldSpecies: { species: Species; level: StressLevel }[];
};
export type HerdAnimal = {
  id: number;
  name: string;
  species: Species;
  dateOfBirth?: Date | string | null;
  dueInDays?: number | null;
  sick?: boolean;
  onTreatment?: boolean;
};
export type AdviceKind = 'HEAT' | 'COLD' | 'RAIN' | 'WIND' | 'GOOD';
export type Advice = { kind: AdviceKind; level: StressLevel; title: string; detail: string; species: Species[]; tips: string[] };
export type WatchItem = { animalId: number; name: string; species: Species; kind: 'HEAT' | 'COLD'; level: StressLevel; reasons: string[] };

// heat: [mild, moderate, severe, emergency] onset; cold: same order, descending temps.
const SPECIES: Record<Species, SpeciesRule> = {
  COW: { label: 'cattle', heatBy: 'THI', heat: [72, 78, 84, 90], cold: [0, -7, -15, -25] },
  BUFFALO: { label: 'buffaloes', heatBy: 'THI', heat: [70, 75, 81, 87], cold: [8, 3, -2, -8], heatSensitive: true },
  GOAT: { label: 'goats', heatBy: 'THI', heat: [75, 80, 86, 92], cold: [5, 0, -6, -12] },
  SHEEP: { label: 'sheep', heatBy: 'THI', heat: [74, 79, 85, 91], cold: [0, -6, -12, -20] },
  CAMEL: { label: 'camels', heatBy: 'THI', heat: [82, 88, 94, 100], cold: [3, -3, -8, -15] },
  HORSE: { label: 'horses', heatBy: 'FEELS', heat: [29, 32, 35, 38], cold: [0, -7, -15, -25] },
  DONKEY: { label: 'donkeys', heatBy: 'FEELS', heat: [31, 34, 37, 40], cold: [5, 0, -6, -12] },
  DOG: { label: 'dogs', heatBy: 'FEELS', heat: [29, 32, 35, 38], cold: [7, 2, -5, -12] },
  CAT: { label: 'cats', heatBy: 'FEELS', heat: [30, 33, 36, 39], cold: [7, 2, -5, -12] },
  POULTRY: { label: 'poultry', heatBy: 'FEELS', heat: [27, 30, 33, 36], cold: [10, 5, 0, -6], heatSensitive: true },
  RABBIT: { label: 'rabbits', heatBy: 'FEELS', heat: [26, 28, 30, 33], cold: [5, 0, -6, -12], heatSensitive: true },
  OTHER: { label: 'other animals', heatBy: 'FEELS', heat: [30, 33, 36, 39], cold: [3, -3, -10, -18] },
};
const YOUNG_COLD_SHIFT = 8;

const round = (n: number | null | undefined, d = 0) => (n == null || Number.isNaN(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

function thi(tempC: number | null | undefined, rh: number | null | undefined) {
  if (tempC == null || rh == null) return null;
  return (1.8 * tempC + 32) - (0.55 - 0.0055 * rh) * (1.8 * tempC - 26);
}

const heatLevel = (value: number | null | undefined, t: Bands): StressLevel => (value == null ? 'NONE' : value >= t[3] ? 'EMERGENCY' : value >= t[2] ? 'SEVERE' : value >= t[1] ? 'MODERATE' : value >= t[0] ? 'MILD' : 'NONE');
const coldLevel = (value: number | null | undefined, t: Bands, shift = 0): StressLevel =>
  value == null ? 'NONE' : value <= t[3] + shift ? 'EMERGENCY' : value <= t[2] + shift ? 'SEVERE' : value <= t[1] + shift ? 'MODERATE' : value <= t[0] + shift ? 'MILD' : 'NONE';

// WMO weather codes -> label + Ionicons name (the app maps the same keys).
function condition(code: number | string | null | undefined, isDay: number | string | boolean | undefined = 1) {
  const c = Number(code);
  if (c === 0) return { label: isDay ? 'Clear sky' : 'Clear night', icon: isDay ? 'sunny' : 'moon' };
  if (c <= 2) return { label: 'Partly cloudy', icon: isDay ? 'partly-sunny' : 'cloudy-night' };
  if (c === 3) return { label: 'Overcast', icon: 'cloudy' };
  if (c === 45 || c === 48) return { label: 'Fog', icon: 'cloudy' };
  if (c >= 51 && c <= 57) return { label: 'Drizzle', icon: 'rainy' };
  if (c >= 61 && c <= 67) return { label: c >= 65 ? 'Heavy rain' : 'Rain', icon: 'rainy' };
  if (c >= 71 && c <= 77) return { label: 'Snow', icon: 'snow' };
  if (c >= 80 && c <= 82) return { label: 'Rain showers', icon: 'rainy' };
  if (c === 85 || c === 86) return { label: 'Snow showers', icon: 'snow' };
  if (c >= 95) return { label: 'Thunderstorm', icon: 'thunderstorm' };
  return { label: 'Mixed', icon: 'partly-sunny' };
}

/** Turn an Open-Meteo response into per-day farm metrics. */
type Hour = { hour: number; temp?: number | null; rh?: number | null; feels?: number | null; wind?: number | null; thi: number | null };

function summarizeDays(forecast: Forecast) {
  const H = forecast.hourly || {};
  const D = forecast.daily || {};
  const byDate = new Map<string, Hour[]>();
  (H.time || []).forEach((t: string, i: number) => {
    const date = t.slice(0, 10);
    const hour = Number(t.slice(11, 13));
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date)!.push({
      hour,
      temp: H.temperature_2m?.[i],
      rh: H.relative_humidity_2m?.[i],
      feels: H.apparent_temperature?.[i],
      wind: H.wind_speed_10m?.[i],
      thi: thi(H.temperature_2m?.[i], H.relative_humidity_2m?.[i]),
    });
  });
  return (D.time || []).map((date: string, i: number) => {
    const hours = byDate.get(date) || [];
    const thiVals = hours.map((h) => h.thi).filter((v): v is number => v != null);
    const night = hours.filter((h) => h.hour <= 5).map((h) => h.thi).filter((v): v is number => v != null);
    const cond = condition(D.weather_code?.[i]);
    return {
      date,
      code: D.weather_code?.[i],
      condition: cond.label,
      icon: cond.icon,
      tempMax: round(D.temperature_2m_max?.[i], 1),
      tempMin: round(D.temperature_2m_min?.[i], 1),
      feelsMax: round(D.apparent_temperature_max?.[i], 1),
      feelsMin: round(D.apparent_temperature_min?.[i], 1),
      precipMm: round(D.precipitation_sum?.[i], 1),
      precipProb: D.precipitation_probability_max?.[i] ?? null,
      windMax: round(D.wind_speed_10m_max?.[i]),
      gustMax: round(D.wind_gusts_10m_max?.[i]),
      uvMax: round(D.uv_index_max?.[i], 1),
      thiMax: thiVals.length ? round(Math.max(...thiVals)) : null,
      nightThiMin: night.length ? round(Math.min(...night)) : null,
      heatHours: thiVals.filter((v) => v >= 72).length, // hours at or above cattle stress onset
      sunrise: D.sunrise?.[i] || null,
      sunset: D.sunset?.[i] || null,
    };
  });
}

/** Heat and cold level of one day for one species (and optionally young stock). */
function speciesDayRisk(day: DaySummary, species: Species, { young = false } = {}) {
  const s = SPECIES[species] || SPECIES.OTHER;
  const value = s.heatBy === 'THI' ? day.thiMax : day.feelsMax;
  let heat = heatLevel(value, s.heat);
  // No night-time cooling (night THI stays high) means no recovery: one level worse.
  if (heat !== 'NONE' && s.heatBy === 'THI' && day.nightThiMin != null && day.nightThiMin >= s.heat[0] + 2) heat = bump(heat);
  const cold = coldLevel(day.feelsMin, s.cold, young ? YOUNG_COLD_SHIFT : 0);
  return { heat, cold, heatValue: value, heatBy: s.heatBy };
}

const rainy = (d: DaySummary) => (d.precipMm ?? 0) >= 10 || ((d.precipProb ?? 0) >= 70 && (d.precipMm ?? 0) >= 3);
const windy = (d: DaySummary) => (d.windMax ?? 0) >= 40 || (d.gustMax ?? 0) >= 60;

// ------------------------------------------------------------------ advice
type TipTable = Partial<Record<StressLevel, string[]>>;
const HEAT_TIPS: TipTable = {
  MILD: ['Keep cool, clean water in the shade at all times. Animals drink 20-50% more in heat.', 'Make sure every animal can reach shade at midday.'],
  MODERATE: [
    'Feed in the early morning and evening, not at midday.',
    'Avoid moving, loading, vaccinating or hoof-trimming between 11:00 and 16:00.',
    'Add electrolytes or salt to water for milking and working animals.',
  ],
  SEVERE: [
    'Wet the skin of cattle and buffaloes with sprinklers or a hose and run fans. Wetting only the ground does little.',
    'Watch for open-mouth panting, drooling or staggering: move to shade and cool with water straight away.',
    'Postpone breeding or AI: heat stress sharply lowers conception.',
  ],
  EMERGENCY: ['Check animals every 2 hours, including at night. Call a vet for any animal that is down or breathing with its mouth open.'],
};
const COLD_TIPS: TipTable = {
  MILD: ['Provide dry bedding and a draught-free shelter.', 'Offer lukewarm water: animals drink less when water is icy.'],
  MODERATE: [
    'Raise feed energy by 10-20% (extra hay or concentrate). Keeping warm burns energy.',
    'Close windward openings but keep some ventilation for ammonia.',
  ],
  SEVERE: [
    'Bring newborns and sick animals indoors; use calf/kid jackets or safely mounted heat lamps.',
    'Check water points twice a day for ice.',
  ],
  EMERGENCY: ['Watch for shivering, lethargy and cold ears or tail. Warm gradually and call a vet.'],
};
const SPECIES_HEAT: Partial<Record<Species, string>> = {
  BUFFALO: 'Buffaloes have few sweat glands: give wallowing water or showers 2-3 times a day.',
  COW: 'Expect milk yield to drop 10-20%. Use a more energy-dense ration and avoid feeding at midday.',
  POULTRY: 'Reduce bird density, refresh drinkers twice a day and open side curtains.',
  RABBIT: 'Rabbits struggle above 28 °C: put frozen water bottles in hutches and move them to the coolest spot.',
  SHEEP: 'Shear woolly sheep before a hot spell, not during it.',
  HORSE: 'Ride or work early, then hose down and walk until cool.',
  DOG: 'Walk only in the early morning or late evening. Never leave a dog in a vehicle.',
  GOAT: 'Light-skinned goats can sunburn: shade is essential.',
};
const SPECIES_COLD: Partial<Record<Species, string>> = {
  BUFFALO: 'Buffaloes feel cold more than cows: cover them with jute blankets at night.',
  GOAT: 'Goats handle dry cold but not wet cold: keep them dry.',
  POULTRY: 'Close open sides at night but keep ventilation; use brooders for chicks.',
  DONKEY: "Donkey coats aren't waterproof: they need shelter in cold rain.",
  SHEEP: 'Recently shorn sheep need shelter from wind and rain.',
  RABBIT: 'Add extra hay for nesting and cover hutches against wind.',
};
const RAIN_TIPS = [
  'Store hay and feed under cover and check for mould.',
  'Keep floors and bedding dry: mud brings foot rot and mastitis.',
  'Clean and dry teats before milking, then dip after.',
  'Wet weeks raise worm loads, so plan a faecal check or deworming.',
];
const WIND_TIPS = ['Secure roofing sheets, gates and loose items.', 'Use windbreaks: wind makes cold feel far colder.'];

/** Build the herd view: peak risk per species, advice cards and animals to watch. */
function herdOutlook(days: DaySummary[], animals: HerdAnimal[], { horizon = 3 } = {}) {
  const window = days.slice(0, horizon);
  const speciesCount: Partial<Record<Species, number>> = {};
  for (const a of animals) speciesCount[a.species] = (speciesCount[a.species] || 0) + 1;
  const speciesList = Object.keys(speciesCount) as Species[];
  const evalSpecies: Species[] = speciesList.length ? speciesList : ['COW']; // generic view before any animals

  // Per-day overall level = worst across the herd's species.
  const dayRisks: DayRisk[] = days.map((d) => {
    let heat: StressLevel = 'NONE';
    let cold: StressLevel = 'NONE';
    const heatSpecies: DayRisk['heatSpecies'] = [];
    const coldSpecies: DayRisk['coldSpecies'] = [];
    for (const sp of evalSpecies) {
      const r = speciesDayRisk(d, sp);
      if (r.heat !== 'NONE') heatSpecies.push({ species: sp, level: r.heat });
      if (r.cold !== 'NONE') coldSpecies.push({ species: sp, level: r.cold });
      heat = maxLevel(heat, r.heat);
      cold = maxLevel(cold, r.cold);
    }
    return { ...d, heat, cold, heatSpecies, coldSpecies, rain: rainy(d), wind: windy(d), level: maxLevel(heat, cold) };
  });

  const peakHeat = maxLevel(...dayRisks.slice(0, horizon).map((d) => d.heat));
  const peakCold = maxLevel(...dayRisks.slice(0, horizon).map((d) => d.cold));
  const advice: Advice[] = [];

  const tipsUpTo = (table: TipTable, level: StressLevel) => LEVELS.slice(1, rank(level) + 1).flatMap((l) => table[l] || []);
  if (peakHeat !== 'NONE') {
    const affected = [...new Set(dayRisks.slice(0, horizon).flatMap((d) => d.heatSpecies.filter((x) => rank(x.level) >= 1).map((x) => x.species)))];
    const days3 = dayRisks.slice(0, horizon).filter((d) => d.heat !== 'NONE').map((d) => d.date);
    advice.push({
      kind: 'HEAT',
      level: peakHeat,
      title: `${titleLevel(peakHeat)} heat stress`,
      detail: `${affected.map((s) => SPECIES[s]?.label || s).join(', ')} on ${days3.map(shortDay).join(', ')}`,
      species: affected,
      tips: [...tipsUpTo(HEAT_TIPS, peakHeat), ...affected.map((s) => SPECIES_HEAT[s]).filter((t): t is string => Boolean(t))],
    });
  }
  if (peakCold !== 'NONE') {
    const affected = [...new Set(dayRisks.slice(0, horizon).flatMap((d) => d.coldSpecies.map((x) => x.species)))];
    const days3 = dayRisks.slice(0, horizon).filter((d) => d.cold !== 'NONE').map((d) => d.date);
    advice.push({
      kind: 'COLD',
      level: peakCold,
      title: `${titleLevel(peakCold)} cold stress`,
      detail: `${affected.map((s) => SPECIES[s]?.label || s).join(', ')} on ${days3.map(shortDay).join(', ')}`,
      species: affected,
      tips: [...tipsUpTo(COLD_TIPS, peakCold), ...affected.map((s) => SPECIES_COLD[s]).filter((t): t is string => Boolean(t))],
    });
  }
  const wetDays = dayRisks.slice(0, horizon).filter((d) => d.rain);
  if (wetDays.length) {
    advice.push({ kind: 'RAIN', level: 'MILD', title: 'Wet days ahead', detail: wetDays.map((d) => `${shortDay(d.date)} ${d.precipMm ?? 0} mm`).join(', '), species: [], tips: RAIN_TIPS });
  }
  const windDays = dayRisks.slice(0, horizon).filter((d) => d.wind);
  if (windDays.length) {
    advice.push({ kind: 'WIND', level: 'MILD', title: 'Strong wind', detail: windDays.map((d) => `${shortDay(d.date)} gusts ${d.gustMax ?? d.windMax} km/h`).join(', '), species: [], tips: WIND_TIPS });
  }
  if (!advice.length) {
    advice.push({
      kind: 'GOOD',
      level: 'NONE',
      title: 'Comfortable weather',
      detail: 'No heat, cold, rain or wind stress expected in the next days.',
      species: [],
      tips: ['A good window for vaccination, deworming, hoof trimming, weighing or transport.'],
    });
  }

  // Animals that need extra attention given the expected stress.
  const today = new Date(`${days[0]?.date || new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  const watch: WatchItem[] = [];
  for (const a of animals) {
    const ageDays = a.dateOfBirth ? (today.getTime() - new Date(a.dateOfBirth).getTime()) / 86400000 : null;
    const young = ageDays != null && ageDays < 90;
    let heat: StressLevel = 'NONE';
    let cold: StressLevel = 'NONE';
    for (const d of window) {
      const r = speciesDayRisk(d, a.species, { young });
      heat = maxLevel(heat, r.heat);
      cold = maxLevel(cold, r.cold);
    }
    const reasons: string[] = [];
    if (young && (cold !== 'NONE' || heat !== 'NONE')) reasons.push(`only ${Math.max(0, Math.round(ageDays ?? 0))} days old`);
    if (a.dueInDays != null && a.dueInDays <= 30 && (heat !== 'NONE' || cold !== 'NONE')) reasons.push(`due to give birth in ${a.dueInDays} days`);
    if (a.sick && (heat !== 'NONE' || cold !== 'NONE')) reasons.push('recently ill or injured');
    if (a.onTreatment && rank(maxLevel(heat, cold)) >= 2) reasons.push('on medicine');
    if (SPECIES[a.species]?.heatSensitive && rank(heat) >= 2) reasons.push(`${SPECIES[a.species].label} are heat sensitive`);
    if (reasons.length) {
      const kind: WatchItem['kind'] = rank(heat) >= rank(cold) ? 'HEAT' : 'COLD';
      watch.push({ animalId: a.id, name: a.name, species: a.species, kind, level: maxLevel(heat, cold), reasons });
    }
  }
  watch.sort((x, y) => rank(y.level) - rank(x.level));

  return {
    days: dayRisks,
    peak: { heat: peakHeat, cold: peakCold, level: maxLevel(peakHeat, peakCold) },
    advice,
    watch,
    species: speciesList.map((sp) => ({ species: sp, count: speciesCount[sp] ?? 0 })),
    headline: headline(dayRisks.slice(0, horizon), peakHeat, peakCold),
  };
}

const LEVEL_TITLE: Record<StressLevel, string> = { NONE: 'No', MILD: 'Mild', MODERATE: 'Moderate', SEVERE: 'Severe', EMERGENCY: 'Dangerous' };
function titleLevel(l: StressLevel) {
  return LEVEL_TITLE[l];
}
function shortDay(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}
function headline(days: DayRisk[], peakHeat: StressLevel, peakCold: StressLevel) {
  if (!days.length) return 'No forecast available.';
  if (rank(peakHeat) >= rank(peakCold) && peakHeat !== 'NONE') {
    const hot = days.filter((d) => d.heat === peakHeat).map((d) => shortDay(d.date));
    return `${titleLevel(peakHeat)} heat stress expected ${hot.join(', ')}. Plan shade, water and cooling.`;
  }
  if (peakCold !== 'NONE') {
    const cold = days.filter((d) => d.cold === peakCold).map((d) => shortDay(d.date));
    return `${titleLevel(peakCold)} cold stress expected ${cold.join(', ')}. Prepare shelter, bedding and extra feed.`;
  }
  if (days.some((d) => d.rain)) return 'Comfortable temperatures, but rain is coming. Keep bedding and feed dry.';
  return 'Comfortable weather for the herd over the next few days.';
}

export { LEVELS, SPECIES, thi, heatLevel, coldLevel, condition, summarizeDays, speciesDayRisk, herdOutlook, maxLevel, rank, shortDay };
