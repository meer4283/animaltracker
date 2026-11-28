const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { prisma } = require('../lib/prisma');
const { unauthorized, forbidden, notFound } = require('../lib/errors');

/** Verifies the Bearer access token and attaches req.user = { id, role }. */
function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized('Missing access token'));
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { audience: 'animal-tracker-app' });
    if (payload.typ !== 'access') throw new Error('wrong token type');
    req.user = { id: Number(payload.sub), role: payload.role };
    return next();
  } catch (err) {
    const msg = err.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token';
    return next(unauthorized(msg));
  }
}

const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user?.role) ? next() : next(forbidden('Insufficient role'));

/**
 * Loads :animalId and enforces ownership (admins can access everything).
 * Returns 404 rather than 403 for other users' animals to avoid leaking ids.
 */
async function loadAnimal(req, _res, next) {
  try {
    const id = Number(req.params.animalId);
    if (!Number.isInteger(id) || id <= 0) return next(notFound('Animal'));
    const animal = await prisma.animal.findUnique({ where: { id } });
    if (!animal || (animal.ownerId !== req.user.id && req.user.role !== 'ADMIN')) {
      return next(notFound('Animal'));
    }
    req.animal = animal;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { authenticate, requireRole, loadAnimal };
