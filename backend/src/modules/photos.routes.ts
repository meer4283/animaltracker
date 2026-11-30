import fs from 'fs/promises';
import express from 'express';
import { prisma } from '../lib/prisma';
import { ah, notFound, badRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { animalMedia, publicUrl, removeUpload, isVideo } from '../middleware/upload';
import { publishEvent } from '../lib/rabbitmq';
import { logActivity, removeActivitiesFor } from '../services/activity';
import { z, id, date, pagination, pageArgs, pageMeta } from './common';

// Mounted at /api/animals/:animalId/photos
const router = express.Router({ mergeParams: true });
const params = z.object({ animalId: id, photoId: id });

router.get(
  '/',
  validate({ query: pagination.extend({ limit: z.coerce.number().int().min(1).max(100).default(60) }) }),
  ah(async (req, res) => {
    const where = { animalId: req.animal.id };
    const [items, total] = await Promise.all([
      prisma.photo.findMany({ where, orderBy: { takenAt: 'desc' }, ...pageArgs(req.query) }),
      prisma.photo.count({ where }),
    ]);
    res.json({ items, meta: pageMeta(req.query, total) });
  }),
);

/**
 * multipart/form-data: photo=<image or video file>, caption?, takenAt?,
 * setAsProfile? (photos only), durationSec? (videos)
 */
router.post(
  '/',
  ...animalMedia('photo'),
  ah(async (req, res) => {
    if (!req.file) throw badRequest('A photo or video file is required (multipart field "photo")');
    const video = isVideo(req.file.mimetype);
    const meta = z
      .object({
        caption: z.string().trim().max(255).optional(),
        takenAt: date.optional(),
        setAsProfile: z.enum(['true', 'false']).optional(),
        durationSec: z.coerce.number().min(0).max(24 * 3600).optional(),
      })
      .safeParse(req.body);
    if (!meta.success) {
      await fs.unlink(req.file.path).catch(() => {});
      throw badRequest('Validation failed', meta.error.flatten());
    }
    const a = req.animal;
    const photo = await prisma.photo.create({
      data: {
        animalId: a.id,
        uploadedBy: req.user.id,
        fileName: req.file.filename,
        url: publicUrl(req.file.path),
        mimeType: req.file.mimetype,
        mediaType: video ? 'VIDEO' : 'PHOTO',
        sizeBytes: BigInt(req.file.size),
        durationSec: video ? meta.data.durationSec ?? null : null,
        caption: meta.data.caption || null,
        takenAt: meta.data.takenAt || new Date(),
        weightKgAtTime: a.currentWeightKg,
      },
    });
    if (!video && (meta.data.setAsProfile === 'true' || !a.profilePhotoUrl)) {
      await prisma.animal.update({ where: { id: a.id }, data: { profilePhotoUrl: photo.url } });
    }
    await logActivity({
      animalId: a.id,
      userId: req.user.id,
      type: 'PHOTO',
      title: photo.caption || (video ? 'Added a video' : 'Added a photo'),
      refType: 'photo',
      refId: photo.id,
      occurredAt: photo.takenAt,
      metadata: { url: photo.url, mediaType: photo.mediaType },
    });
    await publishEvent('photo.uploaded', { animalId: a.id, photoId: photo.id, userId: req.user.id });
    res.status(201).json({ photo });
  }),
);

router.post(
  '/:photoId/profile',
  validate({ params }),
  ah(async (req, res) => {
    const photo = await prisma.photo.findFirst({ where: { id: req.params.photoId, animalId: req.animal.id } });
    if (!photo) throw notFound('Photo');
    if (photo.mediaType === 'VIDEO') throw badRequest('A video cannot be the profile picture');
    const animal = await prisma.animal.update({ where: { id: req.animal.id }, data: { profilePhotoUrl: photo.url } });
    res.json({ animal });
  }),
);

router.delete(
  '/:photoId',
  validate({ params }),
  ah(async (req, res) => {
    const photo = await prisma.photo.findFirst({ where: { id: req.params.photoId, animalId: req.animal.id } });
    if (!photo) throw notFound('Photo');
    await prisma.photo.delete({ where: { id: photo.id } });
    await removeActivitiesFor('photo', photo.id);
    await removeUpload(photo.url);
    if (req.animal.profilePhotoUrl === photo.url) {
      const next = await prisma.photo.findFirst({ where: { animalId: req.animal.id, mediaType: 'PHOTO' }, orderBy: { takenAt: 'desc' } });
      await prisma.animal.update({ where: { id: req.animal.id }, data: { profilePhotoUrl: next?.url ?? null } });
    }
    res.status(204).end();
  }),
);

export default router;
