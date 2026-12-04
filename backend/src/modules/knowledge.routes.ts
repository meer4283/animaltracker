/**
 * AI knowledge base: upload care guides the AI experts answer from.
 * Mounted at /api/knowledge.
 *
 * A document belongs to one farm (its owner and team can use it), or to the
 * shared library (ownerId null, uploaded by admins, used by every farm).
 */
import fs from 'fs/promises';
import path from 'path';
import express from 'express';
import type { KnowledgeDocument } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ah, badRequest, forbidden, notFound, type ValidatedRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { knowledgeFile, UPLOAD_ROOT } from '../middleware/upload';
import { sendToQueue, QUEUES } from '../lib/rabbitmq';
import { accessibleHerds, can, resolveHerd, roleFor, type Actor } from '../services/access';
import { absolutePath, canEmbed, forgetDocument, KNOWLEDGE_MIMES, searchKnowledge } from '../services/knowledge';
import env from '../config/env';
import { LANGUAGE_CODES } from '../services/ai/languages';
import { z, id } from './common';

const router = express.Router();

const SPECIES = ['COW', 'BUFFALO', 'GOAT', 'SHEEP', 'CAMEL', 'HORSE', 'DONKEY', 'DOG', 'CAT', 'POULTRY', 'RABBIT', 'OTHER'] as const;

/** What the user may do with a document. */
async function permissionsFor(user: Actor, doc: Pick<KnowledgeDocument, 'ownerId'>) {
  if (doc.ownerId == null) return { view: true, edit: user.role === 'ADMIN', shared: true };
  const role = await roleFor(user, doc.ownerId);
  return { view: !!role && can(role, 'view'), edit: !!role && can(role, 'manage'), shared: false };
}

async function load(req: ValidatedRequest, need: 'view' | 'edit') {
  const doc = await prisma.knowledgeDocument.findUnique({ where: { id: Number(req.params.documentId) } });
  if (!doc) throw notFound('Document');
  const perms = await permissionsFor(req.user, doc);
  if (!perms.view) throw notFound('Document');
  if (need === 'edit' && !perms.edit) {
    throw forbidden(doc.ownerId == null ? 'Only admins can change the shared library' : 'Only the farm owner or a manager can change its documents');
  }
  return { doc, perms };
}

const view = (d: KnowledgeDocument & { owner?: { id: number; name: string; farmName: string | null } | null }, perms: { edit: boolean; shared: boolean }) => ({
  id: d.id,
  ownerId: d.ownerId,
  farm: d.owner ? d.owner.farmName || `${d.owner.name}'s farm` : null,
  title: d.title,
  description: d.description,
  species: d.species,
  language: d.language,
  fileName: d.fileName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  status: d.status,
  error: d.error,
  pages: d.pages,
  wordCount: d.wordCount,
  chunkCount: d.chunkCount,
  embedded: !!d.embeddingModel,
  embeddingModel: d.embeddingModel,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
  shared: perms.shared,
  canEdit: perms.edit,
});

router.get(
  '/',
  ah(async (req, res) => {
    const herds = await accessibleHerds(req.user);
    const docs = await prisma.knowledgeDocument.findMany({
      where: { OR: [{ ownerId: null }, { ownerId: { in: herds.map((h) => h.ownerId) } }] },
      orderBy: [{ ownerId: 'asc' }, { createdAt: 'desc' }],
      include: { owner: { select: { id: true, name: true, farmName: true } } },
    });
    const items = await Promise.all(docs.map(async (d) => view(d, await permissionsFor(req.user, d))));
    res.json({
      items,
      embeddings: { enabled: canEmbed(), model: env.OPENAI_EMBEDDING_MODEL },
      maxMb: env.MAX_DOCUMENT_MB,
      canUploadShared: req.user.role === 'ADMIN',
    });
  }),
);

/**
 * multipart/form-data: file=<PDF | .docx | .txt | .md>, title?, description?,
 * species?, language?, ownerId? (a farm you manage), shared=true (admins: for every farm)
 */
router.post(
  '/',
  ah(async (req, _res, next) => {
    // Decide where the file goes before multer writes it.
    const shared = req.query.shared === 'true';
    if (shared) {
      if (req.user.role !== 'ADMIN') throw forbidden('Only admins can add to the shared library');
      req.uploadOwnerId = 0;
    } else {
      const { ownerId } = await resolveHerd(req.user, req.query.ownerId ? Number(req.query.ownerId) : null, 'manage');
      req.uploadOwnerId = ownerId;
    }
    next();
  }),
  knowledgeFile('file'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest(`Choose a PDF, Word or text file (field "file", up to ${env.MAX_DOCUMENT_MB} MB)`);
    const file = req.file;
    try {
      const meta = z
        .object({
          title: z.string().trim().max(191).optional(),
          description: z.string().trim().max(500).optional(),
          species: z.enum(SPECIES).optional().or(z.literal('').transform(() => undefined)),
          language: z.enum(LANGUAGE_CODES).optional(),
        })
        .safeParse(req.body);
      if (!meta.success) throw badRequest('Validation failed', meta.error.flatten());
      // Some phones send PDFs as application/octet-stream; multer already rejected unknown types.
      const mime = KNOWLEDGE_MIMES[file.mimetype] ? file.mimetype : 'application/pdf';
      const title = meta.data.title || path.parse(file.originalname).name.replace(/[_-]+/g, ' ').trim() || 'Document';
      const doc = await prisma.knowledgeDocument.create({
        data: {
          ownerId: req.uploadOwnerId || null,
          title,
          description: meta.data.description || null,
          species: meta.data.species ?? null,
          language: meta.data.language ?? 'en',
          fileName: file.originalname.slice(0, 255),
          filePath: path.relative(UPLOAD_ROOT, file.path),
          mimeType: mime,
          sizeBytes: file.size,
          createdBy: req.user.id,
        },
        include: { owner: { select: { id: true, name: true, farmName: true } } },
      });
      await sendToQueue(QUEUES.KNOWLEDGE_INGEST, { documentId: doc.id });
      res.status(201).json({ document: view(doc, await permissionsFor(req.user, doc)) });
    } catch (err) {
      await fs.unlink(file.path).catch(() => {});
      throw err;
    }
  }),
);

router.get(
  '/:documentId',
  validate({ params: z.object({ documentId: id }) }),
  ah(async (req, res) => {
    const { doc, perms } = await load(req, 'view');
    const chunks = await prisma.knowledgeChunk.findMany({
      where: { documentId: doc.id },
      orderBy: { position: 'asc' },
      select: { id: true, position: true, pageFrom: true, pageTo: true, heading: true, content: true, tokens: true, embedding: true },
    });
    const owner = doc.ownerId ? await prisma.user.findUnique({ where: { id: doc.ownerId }, select: { id: true, name: true, farmName: true } }) : null;
    res.json({
      document: view({ ...doc, owner }, perms),
      chunks: chunks.map((c) => ({ ...c, embedding: undefined, embedded: !!c.embedding, preview: c.content.slice(0, 280) })),
    });
  }),
);

router.patch(
  '/:documentId',
  validate({
    params: z.object({ documentId: id }),
    body: z.object({
      title: z.string().trim().min(1).max(191).optional(),
      description: z.string().trim().max(500).nullable().optional(),
      species: z.enum(SPECIES).nullable().optional(),
      language: z.enum(LANGUAGE_CODES).optional(),
    }),
  }),
  ah(async (req, res) => {
    const { doc, perms } = await load(req, 'edit');
    const updated = await prisma.knowledgeDocument.update({ where: { id: doc.id }, data: req.body, include: { owner: { select: { id: true, name: true, farmName: true } } } });
    res.json({ document: view(updated, perms) });
  }),
);

/** Read the file again (e.g. after adding an OpenAI key, to add embeddings). */
router.post(
  '/:documentId/reindex',
  validate({ params: z.object({ documentId: id }) }),
  ah(async (req, res) => {
    const { doc, perms } = await load(req, 'edit');
    const updated = await prisma.knowledgeDocument.update({
      where: { id: doc.id },
      data: { status: 'PROCESSING', error: null },
      include: { owner: { select: { id: true, name: true, farmName: true } } },
    });
    forgetDocument(doc.id);
    await sendToQueue(QUEUES.KNOWLEDGE_INGEST, { documentId: doc.id });
    res.json({ document: view(updated, perms) });
  }),
);

router.delete(
  '/:documentId',
  validate({ params: z.object({ documentId: id }) }),
  ah(async (req, res) => {
    const { doc } = await load(req, 'edit');
    await prisma.knowledgeDocument.delete({ where: { id: doc.id } });
    forgetDocument(doc.id);
    await fs.unlink(absolutePath(doc)).catch(() => {});
    res.status(204).end();
  }),
);

/** Try a question against the library: shows which passages the AI would read. */
router.post(
  '/search',
  validate({ body: z.object({ question: z.string().trim().min(2).max(1000), species: z.enum(SPECIES).optional(), ownerId: id.optional() }) }),
  ah(async (req, res) => {
    const herds = await accessibleHerds(req.user);
    const ownerIds = req.body.ownerId ? herds.filter((h) => h.ownerId === req.body.ownerId).map((h) => h.ownerId) : herds.map((h) => h.ownerId);
    const hits = await searchKnowledge(req.body.question, { ownerIds, species: req.body.species ?? null, limit: 5 });
    res.json({ hits, embeddings: canEmbed() });
  }),
);

export default router;
