import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@prisma/client';
import env from '../config/env';
import { prisma } from '../lib/prisma';
import { unauthorized, forbidden, notFound } from '../lib/errors';
import { roleFor, can, deniedMessage } from '../services/access';

/** Verifies the Bearer access token and attaches req.user = { id, role }. */
function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized('Missing access token'));
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { audience: 'animal-tracker-app' }) as jwt.JwtPayload & { typ?: string; role: UserRole };
    if (payload.typ !== 'access') throw new Error('wrong token type');
    req.user = { id: Number(payload.sub), role: payload.role };
    return next();
  } catch (err) {
    const msg = err instanceof Error && err.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token';
    return next(unauthorized(msg));
  }
}

const requireRole = (...roles: UserRole[]) => (req: Request, _res: Response, next: NextFunction) =>
  roles.includes(req.user?.role) ? next() : next(forbidden('Insufficient role'));

/**
 * Loads :animalId and enforces shared-herd access (see services/access.js).
 * Required permission comes from the HTTP method:
 *   GET/HEAD           view
 *   POST/PUT/PATCH     edit
 *   DELETE             edit on sub-records, manage on the animal itself
 * Animals the user can't see are 404 (no id leaking); visible but not
 * permitted is 403. Sets req.animal and req.animalRole.
 */
function requiredPerm(req: Request) {
  if (req.method === 'GET' || req.method === 'HEAD') return 'view';
  if (req.method === 'DELETE') {
    // /api/animals/:animalId with nothing after it = deleting the animal.
    const rest = req.originalUrl.split('?')[0].replace(/\/+$/, '').split('/').slice(4);
    return rest.length === 0 ? 'manage' : 'edit';
  }
  return 'edit';
}

async function loadAnimal(req: Request, _res: Response, next: NextFunction) {
  try {
    const id = Number(req.params.animalId);
    if (!Number.isInteger(id) || id <= 0) return next(notFound('Animal'));
    const animal = await prisma.animal.findUnique({ where: { id } });
    if (!animal) return next(notFound('Animal'));
    const role = await roleFor(req.user, animal.ownerId);
    if (!role || !can(role, 'view')) return next(notFound('Animal'));
    const perm = requiredPerm(req);
    if (!can(role, perm)) {
      return next(forbidden(deniedMessage(role, perm)));
    }
    req.animal = animal;
    req.animalRole = role;
    return next();
  } catch (err) {
    return next(err);
  }
}

export { authenticate, requireRole, loadAnimal };
