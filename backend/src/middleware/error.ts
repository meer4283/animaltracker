import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '../lib/prisma';
import { AppError, errProp } from '../lib/errors';
import logger from '../lib/logger';

function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'That file is too large to upload' } });
    }
    return res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: err.message } });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        error: { code: 'CONFLICT', message: 'A record with these values already exists', details: err.meta },
      });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Record not found' } });
    }
  }
  // serve-static (/uploads) reports a missing file as a 404 error.
  if (errProp(err, 'status') === 404 || errProp(err, 'statusCode') === 404) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'File not found' } });
  }
  if (errProp(err, 'status') === 413 || errProp(err, 'type') === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request is too large' } });
  }
  if (errProp(err, 'type') === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body' } });
  }
  logger.error({ err, path: req.path }, 'Unhandled error');
  return res.status(500).json({ error: { code: 'INTERNAL', message: 'Internal server error' } });
}

export { notFoundHandler, errorHandler };
