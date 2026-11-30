/**
 * Weather alerts (runs in the worker every 3 hours).
 * For each herd with a farm location and animals, look at today and tomorrow:
 *   HEAT / COLD  when stress reaches MODERATE (or MILD for vulnerable animals)
 *   STORM        heavy rain (25 mm+) or strong gusts (70 km/h+)
 * Each herd gets at most one alert per day and kind (weather_alert_log), sent
 * in-app + push + email to the owner and team members who keep weather alerts on.
 */
import logger from '../lib/logger';
import { prisma } from '../lib/prisma';
import { notify } from '../services/notify';
import { herdAudience } from '../services/access';
import { fetchForecast } from '../services/weather/openMeteo';
import { summarizeDays, herdOutlook, rank, shortDay, SPECIES } from '../services/weather/livestock';
import type { WeatherAlertKind } from '@prisma/client';
import { herdAnimals, locationOf } from '../services/weather';
import { errMsg, errProp } from '../lib/errors';
import type { AdviceKind, StressLevel } from '../services/weather/livestock';

type HerdOutlook = ReturnType<typeof herdOutlook>;
type WeatherAlert = { kind: WeatherAlertKind; level: StressLevel; date: string; title: string; body: string };

const LEVEL_WORD: Record<StressLevel, string> = {
  NONE: 'No', MILD: 'Mild', MODERATE: 'Moderate', SEVERE: 'Severe', EMERGENCY: 'Dangerous' };

function alertsForHerd(outlook: HerdOutlook): WeatherAlert[] {
  const out: WeatherAlert[] = [];
  for (const d of outlook.days.slice(0, 2)) {
    const watchHeat = outlook.watch.filter((w) => w.kind === 'HEAT');
    const watchCold = outlook.watch.filter((w) => w.kind === 'COLD');
    const heatTrigger = rank(d.heat) >= 2 || (rank(d.heat) >= 1 && watchHeat.length);
    const coldTrigger = rank(d.cold) >= 2 || (rank(d.cold) >= 1 && watchCold.length);
    const advice = (kind: AdviceKind) => outlook.advice.find((a) => a.kind === kind);
    if (heatTrigger) {
      const species = d.heatSpecies.map((x) => SPECIES[x.species]?.label || x.species).join(', ');
      const tips = (advice('HEAT')?.tips || []).slice(0, 2).join(' ');
      out.push({
        kind: 'HEAT',
        level: d.heat,
        date: d.date,
        title: `${LEVEL_WORD[d.heat]} heat stress ${shortDay(d.date)}`,
        body: `THI up to ${d.thiMax}, feels like ${d.feelsMax} °C for ${species}.${watchHeat.length ? ` Watch ${watchHeat.slice(0, 3).map((w) => w.name).join(', ')}.` : ''} ${tips}`.trim(),
      });
    }
    if (coldTrigger) {
      const species = d.coldSpecies.map((x) => SPECIES[x.species]?.label || x.species).join(', ');
      const tips = (advice('COLD')?.tips || []).slice(0, 2).join(' ');
      out.push({
        kind: 'COLD',
        level: d.cold,
        date: d.date,
        title: `${LEVEL_WORD[d.cold]} cold ${shortDay(d.date)}`,
        body: `Feels as low as ${d.feelsMin} °C for ${species || 'young stock'}.${watchCold.length ? ` Protect ${watchCold.slice(0, 3).map((w) => w.name).join(', ')}.` : ''} ${tips}`.trim(),
      });
    }
    if ((d.precipMm ?? 0) >= 25 || (d.gustMax ?? 0) >= 70) {
      out.push({
        kind: 'STORM',
        level: 'SEVERE',
        date: d.date,
        title: `Storm warning ${shortDay(d.date)}`,
        body: `${d.precipMm ?? 0} mm rain, gusts up to ${d.gustMax ?? d.windMax} km/h. Secure roofs and loose items, move feed under cover and keep animals sheltered.`,
      });
    }
  }
  return out;
}

async function sendWeatherAlerts() {
  const owners = await prisma.user.findMany({
    where: { isActive: true, farmLatitude: { not: null }, farmLongitude: { not: null }, animals: { some: { status: 'ACTIVE' } } },
    select: { id: true, farmLocation: true, farmLatitude: true, farmLongitude: true },
  });
  let sent = 0;
  for (const owner of owners) {
    try {
      const loc = locationOf(owner);
      if (!loc) continue;
      const [forecast, animals] = await Promise.all([fetchForecast(loc.latitude, loc.longitude), herdAnimals(owner.id)]);
      const outlook = herdOutlook(summarizeDays(forecast), animals, { horizon: 2 });
      for (const alert of alertsForHerd(outlook)) {
        try {
          await prisma.weatherAlertLog.create({ data: { ownerId: owner.id, alertDate: new Date(alert.date), kind: alert.kind, level: alert.level } });
        } catch (err) {
          if (errProp(err, 'code') === 'P2002') continue; // already alerted for this day and kind
          throw err;
        }
        const audience = await prisma.user.findMany({
          where: { id: { in: await herdAudience(owner.id) }, weatherAlerts: true, isActive: true },
          select: { id: true },
        });
        for (const u of audience) {
          await notify({
            userId: u.id,
            type: 'WEATHER_ALERT',
            title: alert.title,
            body: `${loc.name}: ${alert.body}`.slice(0, 1000),
            data: { screen: 'Weather', ownerId: owner.id, kind: alert.kind, date: alert.date },
          });
          sent += 1;
        }
      }
    } catch (err) {
      logger.warn({ err: errMsg(err), ownerId: owner.id }, 'weather alert check failed');
    }
  }
  return sent;
}

export { sendWeatherAlerts, alertsForHerd };
