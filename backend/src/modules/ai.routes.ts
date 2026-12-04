import fs from 'fs/promises';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { Animal } from '@prisma/client';
import { prisma, Prisma } from '../lib/prisma';
import { ah, notFound, badRequest, unavailable } from '../lib/errors';
import { validate } from '../middleware/validate';
import { voiceClip } from '../middleware/upload';
import { sendToQueue, QUEUES } from '../lib/rabbitmq';
import { animalScope, assertAnimalAccess, type Actor } from '../services/access';
import { ruleBrief } from '../services/animalBrief';
import { listExperts } from '../services/ai/experts';
import { replyAsExpert } from '../services/ai/assistant';
import { animalBrief } from '../services/ai/insights';
import { LANGUAGES } from '../services/ai/languages';
import { isVoiceEnabled, speak, transcribe } from '../services/ai/voice';
import { isEnabled, availableProviders, resolveProvider, PROVIDER_KEYS } from '../services/ai/client';
import { z, id, pagination, pageArgs, pageMeta } from './common';

const router = express.Router();
const EXPERTS = ['GENERAL_VET', 'MEDICAL', 'GYNECOLOGIST', 'NUTRITIONIST', 'GROWTH_ANALYST', 'CARETAKER'] as const;
const REPORT_TYPES = ['FULL_HEALTH', 'GROWTH', 'MEDICATION_REVIEW', 'REPRODUCTION', 'PHOTO'] as const;

// AI calls cost money: limit per user.
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => `ai:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'AI usage limit reached, try again later' } },
});

const requireAi = (_req: Request, _res: Response, next: NextFunction) => (isEnabled() ? next() : next(unavailable('AI features are not configured on the server')));

/** Optional animal on a chat / report: must be one the caller can view. */
async function assertAnimal(user: Actor, animalId: number): Promise<Animal>;
async function assertAnimal(user: Actor, animalId?: number | null): Promise<Animal | null>;
async function assertAnimal(user: Actor, animalId?: number | null) {
  if (!animalId) return null;
  try {
    return (await assertAnimalAccess(user, animalId, 'view')).animal;
  } catch {
    throw badRequest('animalId does not reference an animal you can access');
  }
}

/** The caller's preferred reply language (Profile → Language). */
const userLanguage = async (userId: number) =>
  (await prisma.user.findUnique({ where: { id: userId }, select: { language: true } }))?.language ?? 'en';

router.get('/experts', (_req, res) =>
  res.json({ items: listExperts(), enabled: isEnabled(), providers: availableProviders(), voice: isVoiceEnabled(), languages: LANGUAGES }),
);

const providerField = z.enum(PROVIDER_KEYS).nullable().optional();

// ---------- Conversations ----------
router.get(
  '/conversations',
  validate({ query: pagination.extend({ animalId: id.optional() }) }),
  ah(async (req, res) => {
    const where = { userId: req.user.id, ...(req.query.animalId && { animalId: req.query.animalId }) };
    const [items, total] = await Promise.all([
      prisma.aiConversation.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        ...pageArgs(req.query),
        include: {
          animal: { select: { id: true, name: true, profilePhotoUrl: true } },
          messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { content: true, role: true, createdAt: true } },
        },
      }),
      prisma.aiConversation.count({ where }),
    ]);
    res.json({
      items: items.map(({ messages, ...c }) => ({ ...c, lastMessage: messages[0] || null })),
      meta: pageMeta(req.query, total),
    });
  }),
);

router.get(
  '/conversations/:conversationId',
  validate({ params: z.object({ conversationId: id }) }),
  ah(async (req, res) => {
    const conversation = await prisma.aiConversation.findFirst({
      where: { id: req.params.conversationId, userId: req.user.id },
      include: {
        animal: { select: { id: true, name: true, species: true, profilePhotoUrl: true } },
        messages: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!conversation) throw notFound('Conversation');
    res.json({ conversation });
  }),
);

/** Start a conversation, optionally with the first question (answered immediately). */
router.post(
  '/conversations',
  requireAi,
  aiLimiter,
  validate({
    body: z.object({
      expert: z.enum(EXPERTS),
      animalId: id.nullable().optional(),
      message: z.string().trim().min(1).max(4000),
      provider: providerField,
    }),
  }),
  ah(async (req, res) => {
    const { expert, animalId, message } = req.body;
    if (expert === 'CARETAKER' && !animalId) throw badRequest('The personal care assistant needs an animal');
    const provider = resolveProvider(req.body.provider);
    const animal = await assertAnimal(req.user, animalId);
    const reply = await replyAsExpert({ expert, animalId: animal?.id, history: [], userMessage: message, provider, language: await userLanguage(req.user.id), userId: req.user.id });
    const conversation = await prisma.aiConversation.create({
      data: {
        userId: req.user.id,
        animalId: animal?.id ?? null,
        expert,
        provider: req.body.provider || null,
        title: message.length > 80 ? `${message.slice(0, 77)}...` : message,
        messages: {
          create: [
            { role: 'USER', content: message },
            {
              role: 'ASSISTANT',
              content: reply.text,
              sources: reply.sources.length ? reply.sources : undefined,
              provider: reply.provider,
              model: reply.model,
              inputTokens: reply.usage.inputTokens,
              outputTokens: reply.usage.outputTokens,
            },
          ],
        },
      },
      include: { messages: { orderBy: { createdAt: 'asc' } }, animal: { select: { id: true, name: true } } },
    });
    res.status(201).json({ conversation });
  }),
);

router.post(
  '/conversations/:conversationId/messages',
  requireAi,
  aiLimiter,
  validate({
    params: z.object({ conversationId: id }),
    body: z.object({ message: z.string().trim().min(1).max(4000), provider: providerField }),
  }),
  ah(async (req, res) => {
    const conversation = await prisma.aiConversation.findFirst({
      where: { id: req.params.conversationId, userId: req.user.id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!conversation) throw notFound('Conversation');
    // Access may have changed since the chat started (removed from a team).
    if (conversation.animalId) await assertAnimal(req.user, conversation.animalId);
    const reply = await replyAsExpert({
      expert: conversation.expert,
      animalId: conversation.animalId,
      history: conversation.messages,
      userMessage: req.body.message,
      // Per-message override, else the conversation's choice, else the server default.
      provider: resolveProvider(req.body.provider || conversation.provider),
      language: await userLanguage(req.user.id),
      userId: req.user.id,
    });
    // Persist both turns only after a successful answer so retries don't duplicate.
    const [userMsg, assistantMsg] = await prisma.$transaction([
      prisma.aiMessage.create({ data: { conversationId: conversation.id, role: 'USER', content: req.body.message } }),
      prisma.aiMessage.create({
        data: {
          conversationId: conversation.id,
          role: 'ASSISTANT',
          content: reply.text,
          sources: reply.sources.length ? reply.sources : undefined,
          provider: reply.provider,
          model: reply.model,
          inputTokens: reply.usage.inputTokens,
          outputTokens: reply.usage.outputTokens,
        },
      }),
      prisma.aiConversation.update({
        where: { id: conversation.id },
        data: { updatedAt: new Date(), ...(req.body.provider && { provider: req.body.provider }) },
      }),
    ]);
    res.status(201).json({ messages: [userMsg, assistantMsg] });
  }),
);

router.delete(
  '/conversations/:conversationId',
  validate({ params: z.object({ conversationId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.aiConversation.deleteMany({ where: { id: req.params.conversationId, userId: req.user.id } });
    if (!count) throw notFound('Conversation');
    res.status(204).end();
  }),
);

// ---------- Async AI analysis reports (RabbitMQ) ----------
router.post(
  '/reports',
  requireAi,
  aiLimiter,
  validate({
    body: z.object({
      animalId: id,
      type: z.enum(REPORT_TYPES),
      photoId: id.nullable().optional(),
      question: z.string().trim().max(2000).nullable().optional(),
      provider: providerField,
    }),
  }),
  ah(async (req, res) => {
    const provider = resolveProvider(req.body.provider);
    const animal = await assertAnimal(req.user, req.body.animalId);
    if (req.body.type === 'PHOTO') {
      if (!req.body.photoId) throw badRequest('photoId is required for PHOTO reports');
      const photo = await prisma.photo.findFirst({ where: { id: req.body.photoId, animalId: animal.id } });
      if (!photo) throw badRequest('photoId does not belong to this animal');
      if (photo.mediaType === 'VIDEO') throw badRequest('AI assessment works on photos, not videos. Pick a photo or take a screenshot of the video.');
    }
    const report = await prisma.aiReport.create({
      data: {
        userId: req.user.id,
        animalId: animal.id,
        type: req.body.type,
        photoId: req.body.type === 'PHOTO' ? req.body.photoId : null,
        question: req.body.question || null,
        provider,
      },
    });
    await sendToQueue(QUEUES.AI_REPORTS, { reportId: report.id });
    res.status(202).json({ report });
  }),
);

router.get(
  '/reports',
  validate({ query: pagination.extend({ animalId: id.optional() }) }),
  ah(async (req, res) => {
    const where = { userId: req.user.id, ...(req.query.animalId && { animalId: req.query.animalId }) };
    const [items, total] = await Promise.all([
      prisma.aiReport.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(req.query),
        include: { animal: { select: { id: true, name: true } } },
      }),
      prisma.aiReport.count({ where }),
    ]);
    res.json({ items, meta: pageMeta(req.query, total) });
  }),
);

router.get(
  '/reports/:reportId',
  validate({ params: z.object({ reportId: id }) }),
  ah(async (req, res) => {
    const report = await prisma.aiReport.findFirst({
      where: { id: req.params.reportId, userId: req.user.id },
      include: { animal: { select: { id: true, name: true } }, photo: true },
    });
    if (!report) throw notFound('Report');
    res.json({ report });
  }),
);

// ---------- Per-animal assistant ----------
const briefKey = (animalId: number) => ({ scope: 'ANIMAL_BRIEF' as const, refId: animalId, insightDate: new Date(new Date().toISOString().slice(0, 10)) });

/** Everything the animal's assistant screen needs in one call. */
router.get(
  '/animals/:animalId/assistant',
  validate({ params: z.object({ animalId: id }) }),
  ah(async (req, res) => {
    const animal = await assertAnimal(req.user, req.params.animalId);
    const [brief, cached, conversation] = await Promise.all([
      ruleBrief(animal.id),
      prisma.aiInsight.findUnique({ where: { scope_refId_insightDate: briefKey(animal.id) } }),
      prisma.aiConversation.findFirst({
        where: { userId: req.user.id, animalId: animal.id, expert: 'CARETAKER' },
        orderBy: { updatedAt: 'desc' },
        include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 }, _count: { select: { messages: true } } },
      }),
    ]);
    res.json({
      animal: { id: animal.id, name: animal.name, species: animal.species },
      brief,
      aiBrief: cached ? { ...(cached.content as Prisma.JsonObject), provider: cached.provider, model: cached.model, generatedAt: cached.createdAt } : null,
      aiEnabled: isEnabled(),
      conversation: conversation
        ? { id: conversation.id, updatedAt: conversation.updatedAt, messageCount: conversation._count.messages, lastMessage: conversation.messages[0] || null }
        : null,
    });
  }),
);

/** AI version of today's brief (cached per animal per day; refresh to regenerate). */
router.post(
  '/animals/:animalId/brief',
  requireAi,
  aiLimiter,
  validate({ params: z.object({ animalId: id }), body: z.object({ provider: providerField, refresh: z.boolean().optional() }) }),
  ah(async (req, res) => {
    const animal = await assertAnimal(req.user, req.params.animalId);
    const key = briefKey(animal.id);
    if (!req.body.refresh) {
      const cached = await prisma.aiInsight.findUnique({ where: { scope_refId_insightDate: key } });
      if (cached) return res.json({ aiBrief: { ...(cached.content as Prisma.JsonObject), provider: cached.provider, model: cached.model, generatedAt: cached.createdAt }, cached: true });
    }
    const rules = await ruleBrief(animal.id);
    if (!rules) throw notFound('Animal');
    const { brief, provider, model } = await animalBrief({
      animalId: animal.id,
      weatherNote: rules.weather,
      ruleBrief: rules,
      provider: resolveProvider(req.body.provider),
      language: await userLanguage(req.user.id),
    });
    const row = await prisma.aiInsight.upsert({
      where: { scope_refId_insightDate: key },
      create: { ...key, content: brief as unknown as Prisma.InputJsonObject, provider, model, createdBy: req.user.id },
      update: { content: brief as unknown as Prisma.InputJsonObject, provider, model, createdBy: req.user.id },
    });
    res.json({ aiBrief: { ...brief, provider, model, generatedAt: row.createdAt }, cached: false });
  }),
);

// ---------- Voice assistant ----------
const voiceLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => `voice:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Voice limit reached, try again later' } },
});

/** Words that help speech-to-text spell farm names right. */
async function voiceKeywords(user: Actor, animalId?: number | null) {
  const animals = await prisma.animal.findMany({ where: await animalScope(user), select: { name: true }, take: 40 });
  const items = await prisma.inventoryItem.findMany({ where: { ownerId: user.id, archived: false }, select: { name: true }, take: 20 });
  const meds = animalId ? await prisma.medication.findMany({ where: { animalId }, select: { name: true }, take: 10 }) : [];
  return [...new Set([...animals, ...items, ...meds].map((x) => x.name))];
}

/**
 * Ask by voice. multipart: audio=<m4a/aac/mp3/wav>, plus optional
 * conversationId | (expert, animalId), provider, speak=true|false.
 * Returns the transcript, the reply text, an mp3 of the reply and the messages.
 */
router.post(
  '/voice',
  requireAi,
  voiceLimiter,
  voiceClip('audio'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest('Record a question first (multipart field "audio")');
    const audioPath = req.file.path;
    try {
      if (!isVoiceEnabled()) throw unavailable('Voice needs OPENAI_API_KEY on the server');
      const parsed = z
        .object({
          conversationId: id.optional(),
          expert: z.enum(EXPERTS).optional(),
          animalId: id.optional(),
          provider: providerField,
          speak: z.enum(['true', 'false']).default('true'),
        })
        .safeParse(req.body);
      if (!parsed.success) throw badRequest('Validation failed', parsed.error.flatten());
      const body = parsed.data;
      const language = await userLanguage(req.user.id);

      // Continue a chat, or start one (personal assistant when an animal is given).
      let conversation = body.conversationId
        ? await prisma.aiConversation.findFirst({ where: { id: body.conversationId, userId: req.user.id }, include: { messages: { orderBy: { createdAt: 'asc' } } } })
        : null;
      if (body.conversationId && !conversation) throw notFound('Conversation');
      const animalId = conversation?.animalId ?? body.animalId ?? null;
      const animal = await assertAnimal(req.user, animalId);
      const expert = conversation?.expert ?? body.expert ?? (animal ? 'CARETAKER' : 'GENERAL_VET');

      const question = await transcribe(audioPath, { language, keywords: await voiceKeywords(req.user, animal?.id) });
      const reply = await replyAsExpert({
        expert,
        animalId: animal?.id,
        history: conversation?.messages ?? [],
        userMessage: question,
        provider: resolveProvider(body.provider || conversation?.provider),
        language,
        spoken: true,
        userId: req.user.id,
      });
      const audioUrl = body.speak === 'true' ? await speak(reply.text, { userId: req.user.id, language }) : null;

      if (!conversation) {
        conversation = await prisma.aiConversation.create({
          data: {
            userId: req.user.id,
            animalId: animal?.id ?? null,
            expert,
            provider: body.provider || null,
            title: question.length > 80 ? `${question.slice(0, 77)}...` : question,
          },
          include: { messages: true },
        });
      }
      const [userMsg, assistantMsg] = await prisma.$transaction([
        prisma.aiMessage.create({ data: { conversationId: conversation.id, role: 'USER', content: question } }),
        prisma.aiMessage.create({
          data: {
            conversationId: conversation.id,
            role: 'ASSISTANT',
            content: reply.text,
            audioUrl,
            sources: reply.sources.length ? reply.sources : undefined,
            provider: reply.provider,
            model: reply.model,
            inputTokens: reply.usage.inputTokens,
            outputTokens: reply.usage.outputTokens,
          },
        }),
        prisma.aiConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } }),
      ]);
      res.status(201).json({
        conversationId: conversation.id,
        expert,
        animal: animal ? { id: animal.id, name: animal.name } : null,
        transcript: question,
        reply: reply.text,
        audioUrl,
        language,
        messages: [userMsg, assistantMsg],
      });
    } finally {
      // The question audio is only needed for transcription.
      await fs.unlink(audioPath).catch(() => {});
    }
  }),
);

/** Read an existing answer aloud (cached on the message). */
router.post(
  '/messages/:messageId/speak',
  requireAi,
  voiceLimiter,
  validate({ params: z.object({ messageId: id }) }),
  ah(async (req, res) => {
    const msg = await prisma.aiMessage.findFirst({
      where: { id: req.params.messageId, role: 'ASSISTANT', conversation: { userId: req.user.id } },
    });
    if (!msg) throw notFound('Message');
    if (msg.audioUrl) return res.json({ audioUrl: msg.audioUrl });
    const audioUrl = await speak(msg.content, { userId: req.user.id, language: await userLanguage(req.user.id) });
    await prisma.aiMessage.update({ where: { id: msg.id }, data: { audioUrl } });
    res.json({ audioUrl });
  }),
);

export default router;
