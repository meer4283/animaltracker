import type { Request } from 'express';
import type { OtpPurpose, User } from '@prisma/client';
import crypto from 'crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import env from '../config/env';
import { prisma, Prisma } from '../lib/prisma';
import { ah, unauthorized, conflict, badRequest, AppError, errMsg } from '../lib/errors';
import logger from '../lib/logger';
import { issueOtp, verifyOtp, cooldownSeconds, OTP_MESSAGES } from '../services/otp';
import { queueEmail } from '../services/email';
import { alertEmail, otpEmail, welcomeEmail } from '../services/email/templates';
import { LANGUAGE_CODES } from '../services/ai/languages';
import { deleteAccount, deletionSummary } from '../services/accountDeletion';

/** Alarm sounds shipped in the mobile app (mobile/src/services/localAlerts.ts). */
export const ALARM_SOUNDS = ['farm_bell', 'chime', 'alarm_beep', 'morning', 'default'] as const;
import { isPushEnabled, sendPush } from '../services/push';
import { validate } from '../middleware/validate';
import { authenticate } from '../middleware/auth';

const router = express.Router();

// Brute-force protection on credential endpoints. Looser outside production
// so local testing doesn't lock you out.
const LIMIT_SCALE = env.NODE_ENV === 'production' ? 1 : 10;
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20 * LIMIT_SCALE,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
});

// Small built-in list; a real deployment might use a breached-password API.
const COMMON_PASSWORDS = new Set(['password1', 'password123', 'qwerty123', '12345678a', 'abc12345', 'welcome1', 'letmein1', 'iloveyou1', 'admin123', 'passw0rd']);

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number')
  .refine((v) => !/\s/.test(v), 'Password must not contain spaces')
  .refine((v) => !COMMON_PASSWORDS.has(v.toLowerCase()), 'This password is too common');

const email = z
  .string({ required_error: 'Email is required' })
  .trim()
  .toLowerCase()
  .max(191, 'Email is too long')
  .email('Enter a valid email address');

const validTimezone = (tz: string) => {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const registerSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(120, 'Name is too long')
      .regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u, 'Name can only contain letters, spaces, dots, apostrophes and hyphens'),
    email,
    password,
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9][0-9\s\-()]{6,19}$/, 'Enter a valid phone number, e.g. +92 300 1234567')
      .optional()
      .or(z.literal('').transform(() => undefined)),
    farmName: z.string().trim().max(150, 'Farm name is too long').optional(),
    timezone: z.string().max(64).refine(validTimezone, 'Unknown timezone').optional(),
    language: z.enum(LANGUAGE_CODES).optional(),
  })
  .superRefine((v, ctx) => {
    const local = v.email.split('@')[0];
    if (local.length >= 4 && v.password.toLowerCase().includes(local)) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: 'Password must not contain your email name' });
    }
  });
const otpCode = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');
const loginSchema = z.object({
  email,
  password: z.string().min(1),
});
const refreshSchema = z.object({ refreshToken: z.string().min(20) });

// Real bcrypt hash used to equalise timing when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

const publicUser = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  farmName: u.farmName,
  timezone: u.timezone,
  emailVerified: Boolean(u.emailVerifiedAt),
  emailAlerts: u.emailAlerts,
  emailAlertTypes: u.emailAlertTypes ?? null,
  weatherAlerts: u.weatherAlerts,
  currency: u.currency,
  language: u.language,
  alarmSound: u.alarmSound,
  alarmMode: u.alarmMode,
  farmLocation: u.farmLocation ?? null,
  farmLatitude: u.farmLatitude != null ? Number(u.farmLatitude) : null,
  farmLongitude: u.farmLongitude != null ? Number(u.farmLongitude) : null,
  createdAt: u.createdAt,
});

// Codes get their own, tighter limiter (per IP) on top of per-user cooldowns.
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10 * LIMIT_SCALE,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many code requests, try again later' } },
});

async function sendOtp(user: Pick<User, 'id' | 'email' | 'name'>, purpose: OtpPurpose) {
  const code = await issueOtp(user.id, purpose);
  await queueEmail({ to: user.email, ...otpEmail({ name: user.name, code, purpose, minutes: env.OTP_TTL_MINUTES }) });
}

const cooldownError = (seconds: number) =>
  new AppError(429, `Please wait ${seconds}s before requesting another code`, 'COOLDOWN', { retryAfter: seconds });

/** Password-reset tokens die once the password changes (pwv fingerprint). */
const pwFingerprint = (hash: string) => sha256(hash).slice(0, 16);
function signResetToken(user: Pick<User, 'id' | 'passwordHash'>) {
  return jwt.sign({ sub: String(user.id), typ: 'pwreset', pwv: pwFingerprint(user.passwordHash) }, env.JWT_ACCESS_SECRET, {
    expiresIn: '10m',
    audience: 'animal-tracker-reset',
  });
}

function signAccessToken(user: Pick<User, 'id' | 'role'>) {
  return jwt.sign({ sub: String(user.id), role: user.role, typ: 'access' }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    audience: 'animal-tracker-app',
  });
}

/**
 * Refresh tokens are opaque random strings; only their SHA-256 hash is stored.
 * Each refresh rotates the token. Re-use of an already-rotated token revokes
 * the whole family (stolen-token detection).
 */
async function issueTokens(user: Pick<User, 'id' | 'role'>, req: Request, familyId: string = crypto.randomUUID()) {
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
        language: req.body.language || 'en',
        passwordHash: await bcrypt.hash(req.body.password, 12),
      },
    });
    const { accessToken, refreshToken } = await issueTokens(user, req);
    // Verification code + welcome; failures here must not fail sign-up.
    try {
      await sendOtp(user, 'EMAIL_VERIFY');
      await queueEmail({ to: user.email, ...welcomeEmail({ name: user.name }) });
    } catch (err) {
      logger.warn({ err: errMsg(err) }, 'Could not queue sign-up emails');
    }
    const pendingInvitations = await prisma.invitation.count({
      where: { email: user.email, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    res.status(201).json({ user: publicUser(user), accessToken, refreshToken, pendingInvitations });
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

// ---------- Email verification ----------
router.post(
  '/verify-email',
  authenticate,
  otpLimiter,
  validate({ body: z.object({ code: otpCode }) }),
  ah(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (user.emailVerifiedAt) return res.json({ user: publicUser(user) });
    const result = await verifyOtp(user.id, 'EMAIL_VERIFY', req.body.code);
    if (!result.ok) throw badRequest(OTP_MESSAGES[result.reason], { reason: result.reason, attemptsLeft: result.attemptsLeft });
    const updated = await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    res.json({ user: publicUser(updated) });
  }),
);

router.post(
  '/resend-verification',
  authenticate,
  otpLimiter,
  ah(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (user.emailVerifiedAt) return res.json({ sent: false, alreadyVerified: true });
    const wait = await cooldownSeconds(user.id, 'EMAIL_VERIFY');
    if (wait) throw cooldownError(wait);
    await sendOtp(user, 'EMAIL_VERIFY');
    res.json({ sent: true, expiresInMinutes: env.OTP_TTL_MINUTES, retryAfter: 60 });
  }),
);

// ---------- Forgot password (email OTP) ----------
// Step 1: always answers the same way so it can't be used to find accounts.
router.post(
  '/forgot-password',
  otpLimiter,
  validate({ body: z.object({ email }) }),
  ah(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    if (user?.isActive && !(await cooldownSeconds(user.id, 'PASSWORD_RESET'))) {
      await sendOtp(user, 'PASSWORD_RESET');
    }
    res.json({
      message: 'If an account exists for this email, we sent a 6-digit code.',
      expiresInMinutes: env.OTP_TTL_MINUTES,
      retryAfter: 60,
    });
  }),
);

// Step 2: trade a valid code for a short-lived reset token.
router.post(
  '/verify-reset-code',
  otpLimiter,
  validate({ body: z.object({ email, code: otpCode }) }),
  ah(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { email: req.body.email } });
    if (!user || !user.isActive) {
      await bcrypt.compare(req.body.code, DUMMY_HASH); // keep timing similar
      throw badRequest(OTP_MESSAGES.INVALID, { reason: 'INVALID' });
    }
    const result = await verifyOtp(user.id, 'PASSWORD_RESET', req.body.code);
    if (!result.ok) throw badRequest(OTP_MESSAGES[result.reason], { reason: result.reason, attemptsLeft: result.attemptsLeft });
    res.json({ resetToken: signResetToken(user), expiresInMinutes: 10 });
  }),
);

// Step 3: set the new password; signs out every device and logs this one in.
router.post(
  '/reset-password',
  authLimiter,
  validate({ body: z.object({ resetToken: z.string().min(20), password }) }),
  ah(async (req, res) => {
    let payload: jwt.JwtPayload & { typ?: string; pwv?: string };
    try {
      payload = jwt.verify(req.body.resetToken, env.JWT_ACCESS_SECRET, { audience: 'animal-tracker-reset' }) as jwt.JwtPayload;
    } catch {
      throw badRequest('Reset session expired. Start again.', { reason: 'RESET_EXPIRED' });
    }
    const user = await prisma.user.findUnique({ where: { id: Number(payload.sub) } });
    if (!user || !user.isActive || payload.typ !== 'pwreset' || payload.pwv !== pwFingerprint(user.passwordHash)) {
      throw badRequest('Reset session expired. Start again.', { reason: 'RESET_EXPIRED' });
    }
    if (await bcrypt.compare(req.body.password, user.passwordHash)) {
      throw badRequest('Validation failed', { fieldErrors: { password: ['Choose a password you have not used here before'] } });
    }
    const [updated] = await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        // Receiving the code proves the mailbox, so the email counts as verified.
        data: { passwordHash: await bcrypt.hash(req.body.password, 12), emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
      }),
      prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    const tokens = await issueTokens(updated, req);
    res.json({ user: publicUser(updated), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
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
      timezone: z.string().max(64).refine(validTimezone, 'Unknown timezone').optional(),
      emailAlerts: z.boolean().optional(),
      emailAlertTypes: z
        .array(z.enum(['DOSE_DUE', 'DOSE_MISSED', 'REMINDER', 'HEALTH_ALERT', 'AI_REPORT_READY', 'WEIGHT_ALERT', 'SYSTEM', 'WEATHER_ALERT', 'STOCK_ALERT']))
        .max(9)
        .nullable()
        .optional(),
      weatherAlerts: z.boolean().optional(),
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code, e.g. PKR').optional(),
      language: z.enum(LANGUAGE_CODES).optional(),
      /** Ringtone for reminders and medicine alarms (bundled in the app). */
      alarmSound: z.enum(ALARM_SOUNDS).optional(),
      alarmMode: z.enum(['ALARM', 'NOTIFICATION']).optional(),
      // Farm location for weather; send all three, or null to clear.
      farmLocation: z.string().trim().min(1).max(150).nullable().optional(),
      farmLatitude: z.number().min(-90).max(90).nullable().optional(),
      farmLongitude: z.number().min(-180).max(180).nullable().optional(),
    }).refine(
      (b) => ['farmLatitude', 'farmLongitude'].filter((k) => k in b).length !== 1,
      { message: 'Send farmLatitude and farmLongitude together', path: ['farmLatitude'] },
    ),
  }),
  ah(async (req, res) => {
    const data = { ...req.body };
    if (data.emailAlertTypes === null) data.emailAlertTypes = Prisma.DbNull;
    const user = await prisma.user.update({ where: { id: req.user.id }, data });
    res.json({ user: publicUser(user) });
  }),
);

/** What deleting the account would remove (shown before confirming). */
router.get(
  '/me/deletion',
  authenticate,
  ah(async (req, res) => {
    res.json(await deletionSummary(req.user.id));
  }),
);

/**
 * Permanently delete your account. Needs the current password.
 * Owners: the farm and all its records and files go too. Members: only the account.
 */
router.delete(
  '/me',
  authenticate,
  authLimiter,
  validate({ body: z.object({ password: z.string().min(1, 'Enter your password'), confirm: z.literal('DELETE') }) }),
  ah(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!(await bcrypt.compare(req.body.password, user.passwordHash))) throw badRequest('Password is incorrect');
    await deleteAccount(user.id);
    res.status(204).end();
  }),
);

// Sends a sample alert email so users can check delivery and spam folders.
router.post(
  '/me/test-email',
  authenticate,
  otpLimiter,
  ah(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!user.emailVerifiedAt) throw badRequest('Verify your email first');
    await queueEmail({
      to: user.email,
      ...alertEmail({ name: user.name, type: 'REMINDER', title: 'Email alerts are working', body: 'This is a test alert. Medicine, health and weight alerts will arrive like this.' }),
    });
    res.json({ sent: true });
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

/** Stop pushes to this phone (called on logout, before the token is dropped). */
router.delete(
  '/device-tokens',
  authenticate,
  validate({ body: z.object({ token: z.string().min(10).max(255) }) }),
  ah(async (req, res) => {
    await prisma.deviceToken.deleteMany({ where: { token: req.body.token, userId: req.user.id } });
    res.status(204).end();
  }),
);

/** Send a test push to all my registered phones (checks the Firebase setup end to end). */
router.post(
  '/me/test-push',
  authenticate,
  otpLimiter,
  ah(async (req, res) => {
    const devices = await prisma.deviceToken.findMany({ where: { userId: req.user.id } });
    if (!devices.length) throw badRequest('No phone is registered for push yet. Open the app on your phone and allow notifications.');
    if (!isPushEnabled()) {
      throw new AppError(503, 'Push is not set up on the server (FIREBASE_SERVICE_ACCOUNT is missing)', 'PUSH_NOT_CONFIGURED');
    }
    const result = await sendPush(
      devices.map((d) => d.token),
      { title: `${env.APP_NAME}: notifications are working`, body: 'Medicine, health and weight alerts will arrive like this.', data: { type: 'SYSTEM', kind: 'TEST' } },
    );
    if (result.dead.length) await prisma.deviceToken.deleteMany({ where: { token: { in: result.dead } } });
    if (result.error && !result.success) throw new AppError(502, `Firebase rejected the request: ${result.error}`, 'PUSH_FAILED');
    res.json({ devices: devices.length, delivered: result.success, removed: result.dead.length });
  }),
);

export default router;
export { publicUser, password as passwordSchema };
