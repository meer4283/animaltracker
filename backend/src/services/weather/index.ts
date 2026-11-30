/**
 * Herd weather: forecast for the herd owner's farm location + livestock
 * stress rules applied to the animals in that herd.
 */
import type { Prisma, Species } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { fetchForecast } from './openMeteo';
import { summarizeDays, herdOutlook, condition, thi, speciesDayRisk, SPECIES, shortDay, type HerdAnimal } from './livestock';

type Located = { farmLocation?: string | null; farmLatitude: Prisma.Decimal | number | null; farmLongitude: Prisma.Decimal | number | null };

const DAY = 86400000;

const locationOf = (u: Located | null | undefined) =>
  u && u.farmLatitude != null && u.farmLongitude != null
    ? { name: u.farmLocation || 'Farm', latitude: Number(u.farmLatitude), longitude: Number(u.farmLongitude) }
    : null;

/** Active animals with the flags the rules care about. */
async function herdAnimals(ownerId: number): Promise<HerdAnimal[]> {
  const since = new Date(Date.now() - 30 * DAY);
  const animals = await prisma.animal.findMany({
    where: { ownerId, status: 'ACTIVE' },
    select: {
      id: true,
      name: true,
      species: true,
      gender: true,
      dateOfBirth: true,
      healthRecords: { where: { recordedAt: { gte: since } }, select: { type: true, severity: true, recordedAt: true } },
      medications: { where: { status: 'ACTIVE' }, select: { id: true } },
      reproduction: {
        where: { expectedDueDate: { gte: new Date(Date.now() - DAY) } },
        orderBy: { expectedDueDate: 'asc' },
        take: 1,
        select: { expectedDueDate: true, pregnancyResult: true },
      },
    },
  });
  return animals.map((a) => {
    const due = a.reproduction[0];
    return {
      id: a.id,
      name: a.name,
      species: a.species,
      dateOfBirth: a.dateOfBirth,
      onTreatment: a.medications.length > 0,
      sick: a.healthRecords.some(
        (h) => h.severity === 'HIGH' || h.severity === 'CRITICAL' || ((h.type === 'ILLNESS' || h.type === 'INJURY') && Date.now() - h.recordedAt.getTime() < 14 * DAY),
      ),
      dueInDays: due?.expectedDueDate && due.pregnancyResult !== 'NEGATIVE' ? Math.max(0, Math.round((due.expectedDueDate.getTime() - Date.now()) / DAY)) : null,
    };
  });
}

/** Full weather payload for one herd. Returns { location: null } when no farm location is set. */
async function herdWeather(ownerId: number) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
  const location = locationOf(owner);
  if (!location) return { location: null, herdOwner: { id: owner.id, name: owner.name, farmName: owner.farmName } };

  const [forecast, animals] = await Promise.all([fetchForecast(location.latitude, location.longitude), herdAnimals(ownerId)]);
  const days = summarizeDays(forecast);
  const outlook = herdOutlook(days, animals);
  const c = forecast.current || {};
  const cond = condition(c.weather_code, c.is_day);
  return {
    location: { ...location, timezone: forecast.timezone || null },
    herdOwner: { id: owner.id, name: owner.name, farmName: owner.farmName },
    current: {
      time: c.time,
      temp: c.temperature_2m,
      feelsLike: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
      wind: c.wind_speed_10m,
      precip: c.precipitation,
      isDay: !!c.is_day,
      code: c.weather_code,
      condition: cond.label,
      icon: cond.icon,
      thi: c.temperature_2m != null ? Math.round(thi(Number(c.temperature_2m), Number(c.relative_humidity_2m)) ?? 0) : null,
    },
    ...outlook,
    animalCount: animals.length,
    updatedAt: new Date().toISOString(),
  };
}

/** Compact weather lines for one animal, for AI prompts. Null if unavailable. */
async function weatherNoteForAnimal(animal: { ownerId: number; species: Species; dateOfBirth: Date | null }) {
  try {
    const owner = await prisma.user.findUnique({ where: { id: animal.ownerId } });
    const location = locationOf(owner);
    if (!location) return null;
    const days = summarizeDays(await fetchForecast(location.latitude, location.longitude)).slice(0, 3);
    const young = animal.dateOfBirth ? Date.now() - new Date(animal.dateOfBirth).getTime() < 90 * DAY : false;
    return {
      location: location.name,
      species: SPECIES[animal.species]?.label || animal.species,
      days: days.map((d) => {
        const r = speciesDayRisk(d, animal.species, { young });
        return {
          day: `${shortDay(d.date)} ${d.date}`,
          condition: d.condition,
          tempC: `${d.tempMin}..${d.tempMax}`,
          feelsLikeC: `${d.feelsMin}..${d.feelsMax}`,
          thiMax: d.thiMax,
          rainMm: d.precipMm,
          windKmh: d.windMax,
          heatStress: r.heat,
          coldStress: r.cold,
        };
      }),
    };
  } catch {
    return null; // weather is optional context
  }
}

export { herdWeather, herdAnimals, weatherNoteForAnimal, locationOf };

export type HerdWeather = Awaited<ReturnType<typeof herdWeather>>;
export type HerdWeatherWithForecast = Extract<HerdWeather, { days: unknown }>;
export type AnimalWeatherNote = NonNullable<Awaited<ReturnType<typeof weatherNoteForAnimal>>>;
