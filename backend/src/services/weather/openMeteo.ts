/**
 * Open-Meteo client (free, no API key): https://open-meteo.com
 * Forecasts are cached in memory per ~1 km grid cell for 30 minutes, so the
 * dashboard, the scheduler and AI context share one request.
 */
import env from '../../config/env';
import logger from '../../lib/logger';
import { AppError, errMsg } from '../../lib/errors';

const TTL_MS = 30 * 60 * 1000;
import type { Forecast } from './livestock';

const cache = new Map<string, { at: number; data: Forecast }>();

const HOURLY = ['temperature_2m', 'relative_humidity_2m', 'apparent_temperature', 'wind_speed_10m', 'precipitation_probability', 'precipitation', 'weather_code', 'is_day'];
const DAILY = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max', 'apparent_temperature_min',
  'precipitation_sum', 'precipitation_probability_max', 'wind_speed_10m_max', 'wind_gusts_10m_max', 'uv_index_max', 'sunrise', 'sunset',
];
const CURRENT = ['temperature_2m', 'relative_humidity_2m', 'apparent_temperature', 'weather_code', 'wind_speed_10m', 'is_day', 'precipitation'];

async function getJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000); // Open-Meteo can be slow on rural/mobile networks
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'animal-tracker-api' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    logger.warn({ err: errMsg(err), url: url.split('?')[0] }, 'Weather request failed');
    throw new AppError(503, 'Weather service is unavailable right now', 'WEATHER_UNAVAILABLE');
  } finally {
    clearTimeout(t);
  }
}

async function fetchForecast(latitude: number | string, longitude: number | string): Promise<Forecast> {
  const lat = Number(latitude);
  const lon = Number(longitude);
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  const qs = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: CURRENT.join(','),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
    timezone: 'auto',
    forecast_days: '7',
    wind_speed_unit: 'kmh',
  });
  const data = await getJson<Forecast>(`${env.WEATHER_API_URL}/v1/forecast?${qs}`);
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  return data;
}

const geoCache = new Map<string, { at: number; items: Place[] }>();

/** Place search for the "farm location" picker (cached 24 h per query). */
type GeoResult = { name: string; admin1?: string; admin2?: string; country?: string; country_code?: string; latitude: number; longitude: number; timezone?: string };
export type Place = ReturnType<typeof toPlace>;
const toPlace = (r: GeoResult) => ({
  name: r.name,
  region: [r.admin2, r.admin1].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ') || null,
  country: r.country || null,
  countryCode: r.country_code || null,
  latitude: r.latitude,
  longitude: r.longitude,
  timezone: r.timezone || null,
  label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
});

async function geocode(query: string): Promise<Place[]> {
  const key = query.trim().toLowerCase();
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.items;
  const qs = new URLSearchParams({ name: query, count: '8', language: 'en', format: 'json' });
  const data = await getJson<{ results?: GeoResult[] }>(`${env.GEOCODING_API_URL}/v1/search?${qs}`);
  const items = (data.results || []).map(toPlace);
  geoCache.set(key, { at: Date.now(), items });
  if (geoCache.size > 1000) geoCache.delete(geoCache.keys().next().value as string);
  return items;
}

export { fetchForecast, geocode, cache as _cache };
