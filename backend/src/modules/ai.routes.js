const express = require('express');
const rateLimit = require('express-rate-limit');
const { prisma } = require('../lib/prisma');
const { ah, notFound, badRequest, unavailable } = require('../lib/errors');
const { validate } = require('../middleware/validate');
const { sendToQueue, QUEUES } = require('../lib/rabbitmq');
const { listExperts } = require('../services/ai/experts');
const { replyAsExpert } = require('../services/ai/assistant');
const { isEnabled, availableProviders, resolveProvider, PROVIDER_KEYS } = require('../services/ai/client');
const { z, id, pagination, pageArgs, pageMeta } = require('./common');

const router = express.Router();
const EXPERTS = ['GENERAL_VET', 'MEDICAL', 'GYNECOLOGIST', 'NUTRITIONIST', 'GROWTH_ANALYST'];
const REPORT_TYPES = ['FULL_HEALTH', 'GROWTH', 'MEDICATION_REVIEW', 'REPRODUCTION', 'PHOTO'];

// AI calls cost money: limit per user.
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => `ai:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'AI usage limit reached, try again later' } },
});

const requireAi = (_req, _res, next) => (isEnabled() ? next() : next(unavailable('AI features are not configured on the server')));

async function assertAnimal(userId, animalId) {
  if (!animalId) return null;
  const a = await prisma.animal.findFirst({ where: { id: animalId, ownerId: userId } });
  if (!a) throw badRequest('animalId does not reference one of your animals');
  return a;
}

router.get('/experts', (_req, res) =>
  res.json({ items: listExperts(), enabled: isEnabled(), providers: availableProviders() }),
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
    const provider = resolveProvider(req.body.provider);
    const animal = await assertAnimal(req.user.id, animalId);
    const reply = await replyAsExpert({ expert, animalId: animal?.id, history: [], userMessage: message, provider });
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
    const reply = await replyAsExpert({
      expert: conversation.expert,
      animalId: conversation.animalId,
      history: conversation.messages,
      userMessage: req.body.message,
      // Per-message override, else the conversation's choice, else the server default.
      provider: resolveProvider(req.body.provider || conversation.provider),
    });
    // Persist both turns only after a successful answer so retries don't duplicate.
    const [userMsg, assistantMsg] = await prisma.$transaction([
      prisma.aiMessage.create({ data: { conversationId: conversation.id, role: 'USER', content: req.body.message } }),
      prisma.aiMessage.create({
        data: {
          conversationId: conversation.id,
          role: 'ASSISTANT',
          content: reply.text,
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
    const animal = await assertAnimal(req.user.id, req.body.animalId);
    if (req.body.type === 'PHOTO') {
      if (!req.body.photoId) throw badRequest('photoId is required for PHOTO reports');
      const photo = await prisma.photo.findFirst({ where: { id: req.body.photoId, animalId: animal.id } });
      if (!photo) throw badRequest('photoId does not belong to this animal');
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

module.exports = router;
