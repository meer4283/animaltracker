/**
 * Weather-aware herd care.
 *   GET  /weather?ownerId=       forecast + livestock stress + advice for a herd
 *   GET  /weather/geocode?q=     place search for the farm location
 *   GET  /weather/plan?ownerId=  today's cached AI care plan (if any)
 *   POST /weather/plan           generate today's AI care plan (once per herd per day)
 */
import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma, Prisma } from '../lib/prisma';
import { ah, badRequest, notFound, unavailable } from '../lib/errors';
import { validate } from '../middleware/validate';
import { accessibleHerds, roleFor, can, type Actor } from '../services/access';
import { herdWeather, herdAnimals, locationOf } from '../services/weather';
import { geocode } from '../services/weather/openMeteo';
import { weatherPlan } from '../services/ai/insights';
import { isEnabled, resolveProvider, PROVIDER_KEYS } from '../services/ai/client';
import { id } from './common';

const router = express.Router();
const today = () => new Date(new Date().toISOString().slice(0, 10));

/**
 * Which herd to show: the requested one (must be visible), else my own if it
 * has a location, else the first shared farm with a location, else my own.
 */
async function pickHerd(user: Actor, ownerId?: number | null) {
  const herds = await accessibleHerds(user);
  if (ownerId) {
    if (!can(await roleFor(user, ownerId), 'view')) throw notFound('Herd');
    return { ownerId, herds };
  }
  const owners = await prisma.user.findMany({
    where: { id: { in: herds.map((h) => h.ownerId) } },
    select: { id: true, farmLatitude: true, farmLongitude: true },
  });
  const withLoc = new Set(owners.filter((o) => locationOf(o)).map((o) => o.id));
  const pick = withLoc.has(user.id) ? user.id : herds.find((h) => withLoc.has(h.ownerId))?.ownerId ?? user.id;
  return { ownerId: pick, herds };
}

async function herdChoices(herds: { ownerId: number; role: string }[]) {
  const users = await prisma.user.findMany({
    where: { id: { in: herds.map((h) => h.ownerId) } },
    select: { id: true, name: true, farmName: true, farmLocation: true, farmLatitude: true, farmLongitude: true },
  });
  return herds.map((h) => {
    const u = users.find((x) => x.id === h.ownerId);
    return { ownerId: h.ownerId, role: h.role, name: u?.farmName || `${u?.name}'s farm`, location: u?.farmLocation || null, hasLocation: !!locationOf(u) };
  });
}

router.get(
  '/',
  validate({ query: z.object({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId, herds } = await pickHerd(req.user, req.query.ownerId);
    const [weather, choices] = await Promise.all([herdWeather(ownerId), herdChoices(herds)]);
    res.json({ ...weather, herds: choices, canEditLocation: ownerId === req.user.id });
  }),
);

router.get(
  '/geocode',
  validate({ query: z.object({ q: z.string().trim().min(2).max(100) }) }),
  ah(async (req, res) => {
    res.json({ items: await geocode(req.query.q) });
  }),
);

const planLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => `wplan:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many plan requests, try again later' } },
});

router.get(
  '/plan',
  validate({ query: z.object({ ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const { ownerId } = await pickHerd(req.user, req.query.ownerId);
    const cached = await prisma.aiInsight.findUnique({ where: { scope_refId_insightDate: { scope: 'WEATHER_PLAN', refId: ownerId, insightDate: today() } } });
    res.json({ plan: cached?.content ?? null, provider: cached?.provider ?? null, model: cached?.model ?? null, aiEnabled: isEnabled() });
  }),
);

router.post(
  '/plan',
  planLimiter,
  validate({ body: z.object({ ownerId: id.optional(), provider: z.enum(PROVIDER_KEYS).nullable().optional(), refresh: z.boolean().optional() }) }),
  ah(async (req, res) => {
    if (!isEnabled()) throw unavailable('AI features are not configured on the server');
    const { ownerId } = await pickHerd(req.user, req.body.ownerId);
    const key = { scope: 'WEATHER_PLAN' as const, refId: ownerId, insightDate: today() };
    if (!req.body.refresh) {
      const cached = await prisma.aiInsight.findUnique({ where: { scope_refId_insightDate: key } });
      if (cached) return res.json({ plan: cached.content, provider: cached.provider, model: cached.model, cached: true });
    }
    const weather = await herdWeather(ownerId);
    if (!weather.location) throw badRequest('Set the farm location first');
    const animals = await herdAnimals(ownerId);
    const language = (await prisma.user.findUnique({ where: { id: req.user.id }, select: { language: true } }))?.language;
    const { plan, provider, model } = await weatherPlan({ weather, animals, provider: resolveProvider(req.body.provider), language });
    await prisma.aiInsight.upsert({
      where: { scope_refId_insightDate: key },
      create: { ...key, content: plan as unknown as Prisma.InputJsonObject, provider, model, createdBy: req.user.id },
      update: { content: plan as unknown as Prisma.InputJsonObject, provider, model, createdBy: req.user.id },
    });
    res.json({ plan, provider, model, cached: false });
  }),
);

export default router;
