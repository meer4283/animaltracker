// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/** Unit tests for the livestock weather rules (no network, no DB). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/services/weather/livestock';
import { alertsForHerd } from '../src/jobs/weatherAlerts';

/** Build a fake Open-Meteo response: one day per entry, 24 flat hours. */
function forecast(days) {
  const hourly = { time: [], temperature_2m: [], relative_humidity_2m: [], apparent_temperature: [], wind_speed_10m: [] };
  const daily = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], apparent_temperature_max: [], apparent_temperature_min: [], precipitation_sum: [], precipitation_probability_max: [], wind_speed_10m_max: [], wind_gusts_10m_max: [], uv_index_max: [] };
  days.forEach((d, i) => {
    const date = `2026-07-${String(i + 1).padStart(2, '0')}`;
    for (let h = 0; h < 24; h += 1) {
      const t = h >= 12 && h <= 16 ? d.max : h <= 5 ? d.min : (d.max + d.min) / 2;
      hourly.time.push(`${date}T${String(h).padStart(2, '0')}:00`);
      hourly.temperature_2m.push(t);
      hourly.relative_humidity_2m.push(d.rh ?? 50);
      hourly.apparent_temperature.push(t + (d.feelsDelta ?? 0));
      hourly.wind_speed_10m.push(d.wind ?? 5);
    }
    daily.time.push(date);
    daily.weather_code.push(d.code ?? 0);
    daily.temperature_2m_max.push(d.max);
    daily.temperature_2m_min.push(d.min);
    daily.apparent_temperature_max.push(d.max + (d.feelsDelta ?? 0));
    daily.apparent_temperature_min.push(d.min + (d.feelsDelta ?? 0));
    daily.precipitation_sum.push(d.rain ?? 0);
    daily.precipitation_probability_max.push(d.rainProb ?? 0);
    daily.wind_speed_10m_max.push(d.wind ?? 5);
    daily.wind_gusts_10m_max.push(d.gust ?? 10);
    daily.uv_index_max.push(6);
  });
  return { hourly, daily };
}

test('THI formula matches reference values', () => {
  assert.equal(Math.round(L.thi(25, 50)), 72); // classic stress onset
  assert.equal(Math.round(L.thi(35, 40)), 83);
  assert.equal(Math.round(L.thi(40, 60)), 94);
  assert.equal(L.thi(null, 50), null);
});

test('comfortable day: no stress, "good window" advice', () => {
  const days = L.summarizeDays(forecast([{ max: 22, min: 12 }, { max: 23, min: 13 }, { max: 21, min: 12 }]));
  const o = L.herdOutlook(days, [{ id: 1, name: 'Bella', species: 'COW' }]);
  assert.equal(o.peak.level, 'NONE');
  assert.equal(o.advice[0].kind, 'GOOD');
  assert.equal(o.watch.length, 0);
});

test('hot humid spell: buffaloes stressed more than cattle; vulnerable animals listed', () => {
  const days = L.summarizeDays(forecast([{ max: 36, min: 29, rh: 60 }, { max: 37, min: 30, rh: 60 }, { max: 34, min: 27, rh: 55 }]));
  const cow = L.speciesDayRisk(days[0], 'COW');
  const buf = L.speciesDayRisk(days[0], 'BUFFALO');
  const camel = L.speciesDayRisk(days[0], 'CAMEL');
  assert.ok(L.rank(buf.heat) >= L.rank(cow.heat), 'buffalo at least as stressed as cattle');
  assert.ok(L.rank(cow.heat) >= L.rank('SEVERE'));
  assert.ok(L.rank(camel.heat) < L.rank(cow.heat), 'camels tolerate heat better');
  const o = L.herdOutlook(days, [
    { id: 1, name: 'Bella', species: 'COW', dueInDays: 10 },
    { id: 2, name: 'Raja', species: 'BUFFALO' },
    { id: 3, name: 'Old Mo', species: 'CAMEL' },
  ]);
  const heat = o.advice.find((a) => a.kind === 'HEAT');
  assert.ok(heat);
  assert.ok(heat.tips.some((t) => /wallow/i.test(t)), 'buffalo-specific tip');
  assert.deepEqual(o.watch.map((w) => w.name).sort(), ['Bella', 'Raja']);
  assert.match(o.headline, /heat stress/i);
});

test('cold night: newborns are flagged before adults', () => {
  const days = L.summarizeDays(forecast([{ max: 15, min: 9, feelsDelta: -2 }, { max: 16, min: 10 }, { max: 17, min: 11 }]));
  const adult = L.speciesDayRisk(days[0], 'GOAT');
  const kid = L.speciesDayRisk(days[0], 'GOAT', { young: true });
  assert.equal(adult.cold, 'NONE');
  assert.ok(L.rank(kid.cold) >= L.rank('MILD'));
  const o = L.herdOutlook(days, [
    { id: 1, name: 'Mini', species: 'GOAT' },
    { id: 2, name: 'Kiddo', species: 'GOAT', dateOfBirth: new Date('2026-06-25T00:00:00Z') },
  ]);
  assert.deepEqual(o.watch.map((w) => w.name), ['Kiddo']);
  assert.equal(o.watch[0].kind, 'COLD');
});

test('rain and wind produce their own advice; weather codes map to icons', () => {
  const days = L.summarizeDays(forecast([{ max: 24, min: 16, rain: 30, rainProb: 90, gust: 75, wind: 45, code: 95 }, { max: 24, min: 16 }, { max: 24, min: 16 }]));
  const o = L.herdOutlook(days, [{ id: 1, name: 'Bella', species: 'COW' }]);
  assert.ok(o.advice.some((a) => a.kind === 'RAIN'));
  assert.ok(o.advice.some((a) => a.kind === 'WIND'));
  assert.equal(L.condition(95).icon, 'thunderstorm');
  assert.equal(L.condition(0, 0).icon, 'moon');
});

test('weather alert job triggers on moderate heat and on storms', () => {
  const hot = L.herdOutlook(L.summarizeDays(forecast([{ max: 37, min: 29, rh: 60 }, { max: 25, min: 15 }])), [{ id: 1, name: 'Bella', species: 'COW' }], { horizon: 2 });
  const alerts = alertsForHerd(hot);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'HEAT');
  assert.match(alerts[0].title, /heat stress/);
  const calm = L.herdOutlook(L.summarizeDays(forecast([{ max: 22, min: 12 }, { max: 22, min: 12, rain: 40 }])), [{ id: 1, name: 'Bella', species: 'COW' }], { horizon: 2 });
  assert.deepEqual(alertsForHerd(calm).map((a) => a.kind), ['STORM']);
});
