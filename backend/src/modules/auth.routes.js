const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const { prisma } = require('../lib/prisma');
const { ah, unauthorized, conflict, badRequest } = require('../lib/errors');
const { validate } = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// Brute-force protection on credential endpoints.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
});

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(191),
  password,
  phone: z.string().trim().max(32).optional(),
  farmName: z.string().trim().max(150).optional(),
  timezone: z.string().max(64).optional(),
});
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});
const refreshSchema = z.object({ refreshToken: z.string().min(20) });

// Real bcrypt hash used to equalise timing when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  farmName: u.farmName,
  timezone: u.timezone,
  createdAt: u.createdAt,
});

function signAccessToken(user) {
  return jwt.sign({ sub: String(user.id), role: user.role, typ: 'access' }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    audience: 'animal-tracker-app',
  });
}

/**
 * Refresh tokens are opaque random strings; only their SHA-256 hash is stored.
 * Each refresh rotates the token. Re-use of an already-rotated token revokes
 * the whole family (stolen-token detection).
 */
async function issueTokens(user, req, familyId = crypto.randomUUID()) {
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const record = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId,
      userAgent: req.get('user-agent')?.slice(0, 255),
      ipAddress: req.ip?.slice(0, 64),
      expiresAt: new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 86400 * 1000),
    },
  });
  return { accessToken: signAccessToken(user), refreshToken, refreshTokenId: record.id };
}

router.post(
  '/register',
  authLimiter,
  validate({ body: registerSchema }),
  ah(async (req, res) => {
    const exists = await prisma.user.findUnique({ where: { email: req.body.email } });
    if (exists) throw conflict('An account with this email already exists');
    const user = await prisma.user.create({
      data: {
        name: req.body.name,
        email: req.body.email,
        phone: req.body.phone,
        farmName: req.body.farmName,
        timezone: req.body.timezone || 'UTC',
        passwordHash: await bcrypt.hash(req.body.password, 12),
      },
    });
    const { accessToken, refreshToken } = await issueTokens(user, req);
    res.status(201).json({ user: publicUser(user), accessToken, refreshToken });
  }),
);

router.post(
  '/login',
  authLimiter,
  validate({ body: loginSchema }),
  ah(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    // Always run bcrypt to keep timing similar for unknown emails.
    const hash = user?.passwordHash || DUMMY_HASH;
    const ok = await bcrypt.compare(req.body.password, hash);
    if (!user || !ok || !user.isActive) throw unauthorized('Invalid email or password');
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const { accessToken, refreshToken } = await issueTokens(user, req);
    res.json({ user: publicUser(user), accessToken, refreshToken });
  }),
);

router.post(
  '/refresh',
  authLimiter,
  validate({ body: refreshSchema }),
  ah(async (req, res) => {
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(req.body.refreshToken) },
      include: { user: true },
    });
    if (!stored) throw unauthorized('Invalid refresh token');
    if (stored.revokedAt) {
      // Token re-use: someone is replaying an old token. Kill the whole session family.
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw unauthorized('Refresh token reuse detected, please log in again');
    }
    if (stored.expiresAt < new Date() || !stored.user.isActive) throw unauthorized('Refresh token expired');

    const tokens = await issueTokens(stored.user, req, stored.familyId);
    await prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date(), replacedById: tokens.refreshTokenId },
    });
    res.json({ user: publicUser(stored.user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
  }),
);

router.post(
  '/logout',
  validate({ body: refreshSchema }),
  ah(async (req, res) => {
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(req.body.refreshToken) } });
    if (stored) {
      await prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    res.status(204).end();
  }),
);

router.get(
  '/me',
  authenticate,
  ah(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    res.json({ user: publicUser(user) });
  }),
);

router.patch(
  '/me',
  authenticate,
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().max(32).nullable().optional(),
      farmName: z.string().trim().max(150).nullable().optional(),
      timezone: z.string().max(64).optional(),
    }),
  }),
  ah(async (req, res) => {
    const user = await prisma.user.update({ where: { id: req.user.id }, data: req.body });
    res.json({ user: publicUser(user) });
  }),
);

router.post(
  '/change-password',
  authenticate,
  authLimiter,
  validate({ body: z.object({ currentPassword: z.string().min(1), newPassword: password }) }),
  ah(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
      throw badRequest('Current password is incorrect');
    }
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await bcrypt.hash(req.body.newPassword, 12) },
      }),
      // Sign out every other device.
      prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    const tokens = await issueTokens(user, req);
    res.json({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
  }),
);

router.post(
  '/device-tokens',
  authenticate,
  validate({ body: z.object({ token: z.string().min(10).max(255), platform: z.enum(['IOS', 'ANDROID']) }) }),
  ah(async (req, res) => {
    const device = await prisma.deviceToken.upsert({
      where: { token: req.body.token },
      create: { ...req.body, userId: req.user.id },
      update: { userId: req.user.id, platform: req.body.platform },
    });
    res.status(201).json({ device });
  }),
);

module.exports = router;
