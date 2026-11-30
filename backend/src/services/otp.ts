import type { OtpPurpose } from '@prisma/client';
/**
 * 6-digit one-time codes sent by email (password reset, email verification).
 *
 * - Only an HMAC of the code is stored (keyed with the server secret, bound to
 *   user + purpose), so a DB leak doesn't reveal live codes.
 * - Issuing a new code invalidates the previous one for the same purpose.
 * - Each code allows OTP_MAX_ATTEMPTS guesses, then it is burned.
 * - A 60 s cooldown between sends stops email bombing.
 */
import crypto from 'crypto';
import env from '../config/env';
import { prisma } from '../lib/prisma';

const RESEND_COOLDOWN_MS = 60 * 1000;

const hashCode = (userId: number, purpose: OtpPurpose, code: string) =>
  crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update(`${userId}:${purpose}:${code}`).digest('hex');

const generateCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

/** Seconds until another code may be sent (0 = now). */
async function cooldownSeconds(userId: number, purpose: OtpPurpose) {
  const last = await prisma.emailOtp.findFirst({ where: { userId, purpose }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
  if (!last) return 0;
  const left = RESEND_COOLDOWN_MS - (Date.now() - last.createdAt.getTime());
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** Create a fresh code (invalidating older ones). Returns the plain code. */
async function issueOtp(userId: number, purpose: OtpPurpose) {
  const code = generateCode();
  const now = new Date();
  await prisma.$transaction([
    prisma.emailOtp.updateMany({ where: { userId, purpose, consumedAt: null }, data: { consumedAt: now } }),
    prisma.emailOtp.create({
      data: {
        userId,
        purpose,
        codeHash: hashCode(userId, purpose, code),
        expiresAt: new Date(now.getTime() + env.OTP_TTL_MINUTES * 60 * 1000),
      },
    }),
  ]);
  return code;
}

/**
 * Check a code. Returns { ok: true, otpId } or { ok: false, reason, attemptsLeft }.
 * A successful check consumes the code.
 */
export type OtpFailure = 'EXPIRED' | 'INVALID' | 'TOO_MANY_ATTEMPTS';
export type OtpResult = { ok: true; otpId: number } | { ok: false; reason: OtpFailure; attemptsLeft: number };

async function verifyOtp(userId: number, purpose: OtpPurpose, code: string): Promise<OtpResult> {
  const otp = await prisma.emailOtp.findFirst({
    where: { userId, purpose, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp || otp.expiresAt < new Date()) return { ok: false, reason: 'EXPIRED', attemptsLeft: 0 };
  if (otp.attempts >= env.OTP_MAX_ATTEMPTS) return { ok: false, reason: 'TOO_MANY_ATTEMPTS', attemptsLeft: 0 };

  const expected = Buffer.from(otp.codeHash, 'hex');
  const actual = Buffer.from(hashCode(userId, purpose, String(code)), 'hex');
  const match = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

  if (!match) {
    const attempts = otp.attempts + 1;
    await prisma.emailOtp.update({
      where: { id: otp.id },
      // Burn the code once the last attempt is used.
      data: { attempts, ...(attempts >= env.OTP_MAX_ATTEMPTS && { consumedAt: new Date() }) },
    });
    const attemptsLeft = Math.max(0, env.OTP_MAX_ATTEMPTS - attempts);
    return { ok: false, reason: attemptsLeft ? 'INVALID' : 'TOO_MANY_ATTEMPTS', attemptsLeft };
  }
  // Conditional update so two parallel requests can't both consume it.
  const { count } = await prisma.emailOtp.updateMany({ where: { id: otp.id, consumedAt: null }, data: { consumedAt: new Date() } });
  if (!count) return { ok: false, reason: 'EXPIRED', attemptsLeft: 0 };
  return { ok: true, otpId: otp.id };
}

const OTP_MESSAGES: Record<OtpFailure, string> = {
  EXPIRED: 'This code has expired. Request a new one.',
  INVALID: 'That code is not correct.',
  TOO_MANY_ATTEMPTS: 'Too many wrong attempts. Request a new code.',
};

export { issueOtp, verifyOtp, cooldownSeconds, OTP_MESSAGES, generateCode };
