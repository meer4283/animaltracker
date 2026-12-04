/**
 * File uploads (multer, disk storage under UPLOAD_DIR):
 *   animalMedia   uploads/animals/<animalId>/      photos + videos
 *   farmFile      uploads/farm/<ownerId>/<kind>/   stock photos, expense receipts (image/PDF)
 *   voiceClip     uploads/voice/tmp/               voice questions (deleted after transcription)
 * File names are random, so the public URLs are unguessable.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import env from '../config/env';
import { badRequest } from '../lib/errors';

export const UPLOAD_ROOT = path.resolve(env.UPLOAD_DIR);
const MB = 1024 * 1024;

const IMAGE: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic' };
const VIDEO: Record<string, string> = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/3gpp': '.3gp', 'video/x-m4v': '.m4v', 'video/webm': '.webm' };
const PDF: Record<string, string> = { 'application/pdf': '.pdf' };
const AUDIO: Record<string, string> = {
  'audio/m4a': '.m4a', 'audio/x-m4a': '.m4a', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/mpeg': '.mp3',
  'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/3gpp': '.3gp',
};

export const isVideo = (mime: string) => mime in VIDEO;
export const isImage = (mime: string) => mime in IMAGE;

function storage(dirFor: (req: Request) => string, types: Record<string, string>) {
  return multer.diskStorage({
    destination(req, _file, cb) {
      const dir = dirFor(req);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename(_req, file, cb) {
      cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${types[file.mimetype] || ''}`);
    },
  });
}

function make(dirFor: (req: Request) => string, types: Record<string, string>, maxMb: number, label: string) {
  return multer({
    storage: storage(dirFor, types),
    limits: { fileSize: maxMb * MB, files: 1 },
    fileFilter(_req, file, cb) {
      if (!types[file.mimetype]) return cb(badRequest(`Only ${label} files are allowed`));
      return cb(null, true);
    },
  });
}

/** Animal photos and videos. Images keep their own (smaller) size limit. */
const animalMediaMulter = make(
  (req) => path.join(UPLOAD_ROOT, 'animals', String(req.animal.id)),
  { ...IMAGE, ...VIDEO },
  Math.max(env.MAX_VIDEO_MB, env.MAX_UPLOAD_MB),
  'JPEG, PNG, WEBP, HEIC, MP4 or MOV',
);
export const animalMedia = (field: string) => [
  animalMediaMulter.single(field),
  (req: Request, _res: Response, next: NextFunction) => {
    if (req.file && isImage(req.file.mimetype) && req.file.size > env.MAX_UPLOAD_MB * MB) {
      fs.unlink(req.file.path, () => {});
      return next(badRequest(`Photos can be at most ${env.MAX_UPLOAD_MB} MB`));
    }
    return next();
  },
];

/** Farm files: the route sets req.uploadDir (after its permission checks). */
export const farmFile = (kind: 'items' | 'receipts', field: string) =>
  make(
    (req) => path.join(UPLOAD_ROOT, 'farm', String(req.uploadOwnerId), kind),
    kind === 'items' ? IMAGE : { ...IMAGE, ...PDF },
    env.MAX_UPLOAD_MB,
    kind === 'items' ? 'JPEG, PNG, WEBP or HEIC' : 'image or PDF',
  ).single(field);

/** Knowledge-base documents (PDF, Word, text). Route sets req.uploadOwnerId; 0 = shared library. */
const DOCS: Record<string, string> = {
  ...PDF,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'text/plain': '.txt',
  'text/markdown': '.md',
};
export const knowledgeFile = (field: string) =>
  make(
    (req) => path.join(UPLOAD_ROOT, 'knowledge', req.uploadOwnerId ? String(req.uploadOwnerId) : 'shared'),
    DOCS,
    env.MAX_DOCUMENT_MB,
    'PDF, Word (.docx) or text',
  ).single(field);

/** Voice question (OpenAI transcription accepts up to 25 MB). */
export const voiceClip = (field: string) =>
  make(() => path.join(UPLOAD_ROOT, 'voice', 'tmp'), AUDIO, 25, 'audio (m4a, aac, mp3, wav, webm)').single(field);

/** Public URL for a file stored under UPLOAD_ROOT. */
export const publicUrl = (absPath: string) =>
  `${env.PUBLIC_BASE_URL}/uploads/${path.relative(UPLOAD_ROOT, absPath).split(path.sep).join('/')}`;

/** Absolute path on disk for a public upload URL (null if outside UPLOAD_ROOT). */
export const pathFromUrl = (url: string) => {
  const rel = url.split('/uploads/')[1];
  if (!rel) return null;
  const abs = path.resolve(UPLOAD_ROOT, rel);
  return abs.startsWith(UPLOAD_ROOT + path.sep) ? abs : null;
};

/** Delete a stored file by its public URL (ignores missing files). */
export const removeUpload = async (url?: string | null) => {
  const p = url ? pathFromUrl(url) : null;
  if (p) await fs.promises.unlink(p).catch(() => {});
};
