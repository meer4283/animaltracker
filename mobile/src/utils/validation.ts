/**
 * Client-side form rules. They mirror the API's zod schemas so users see
 * problems while typing; the server re-checks everything.
 */
import type { AxiosError } from 'axios';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u;
const PHONE_RE = /^\+?[0-9][0-9\s\-()]{6,19}$/;
const COMMON = new Set(['password1', 'password123', 'qwerty123', '12345678a', 'abc12345', 'welcome1', 'letmein1', 'iloveyou1', 'admin123', 'passw0rd']);

export function validateName(v: string) {
  const s = v.trim();
  if (!s) return 'Name is required';
  if (s.length < 2) return 'Name must be at least 2 characters';
  if (s.length > 120) return 'Name is too long';
  if (!NAME_RE.test(s)) return 'Use letters, spaces, dots, apostrophes or hyphens';
  return undefined;
}

export function validateEmail(v: string) {
  const s = v.trim();
  if (!s) return 'Email is required';
  if (!EMAIL_RE.test(s)) return 'Enter a valid email address';
  return undefined;
}

export function validatePhone(v: string) {
  const s = v.trim();
  if (!s) return undefined;
  if (!PHONE_RE.test(s)) return 'Enter a valid phone number, e.g. +92 300 1234567';
  return undefined;
}

export type PasswordRule = { key: string; label: string; ok: boolean };

export function passwordRules(pw: string, email = ''): PasswordRule[] {
  const local = email.trim().toLowerCase().split('@')[0] || '';
  return [
    { key: 'len', label: '8+ characters', ok: pw.length >= 8 && pw.length <= 128 },
    { key: 'lower', label: 'Lowercase letter', ok: /[a-z]/.test(pw) },
    { key: 'upper', label: 'Uppercase letter', ok: /[A-Z]/.test(pw) },
    { key: 'digit', label: 'Number', ok: /[0-9]/.test(pw) },
    {
      key: 'safe',
      label: 'Not common, no spaces or email name',
      ok: pw.length > 0 && !/\s/.test(pw) && !COMMON.has(pw.toLowerCase()) && !(local.length >= 4 && pw.toLowerCase().includes(local)),
    },
  ];
}

/** 0..4 - drives the strength meter. */
export function passwordScore(pw: string, email = '') {
  if (!pw) return 0;
  const rules = passwordRules(pw, email);
  // Too short or unsafe is always weak, whatever else it has.
  if (!rules[0].ok || !rules[4].ok) return 1;
  const passed = rules.filter((r) => r.ok).length;
  const bonus = pw.length >= 12 && /[^A-Za-z0-9]/.test(pw) ? 1 : 0;
  return Math.min(4, Math.max(1, passed - 1 + bonus));
}
export const STRENGTH_LABEL = ['', 'Weak', 'Fair', 'Good', 'Strong'];

export function validatePassword(pw: string, email = '') {
  const failed = passwordRules(pw, email).find((r) => !r.ok);
  return failed ? `Password needs: ${failed.label.toLowerCase()}` : undefined;
}

/** Field errors returned by the API (`error.details.fieldErrors`), first message per field. */
export function serverFieldErrors(err: unknown): Record<string, string> {
  const e = err as AxiosError<{ error?: { details?: { fieldErrors?: Record<string, string[]> } } }>;
  const fe = e?.response?.data?.error?.details?.fieldErrors || {};
  return Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]]));
}

export function apiErrorDetails(err: unknown): { code?: string; reason?: string; attemptsLeft?: number; retryAfter?: number; status?: number } {
  const e = err as AxiosError<{ error?: { code?: string; details?: { reason?: string; attemptsLeft?: number; retryAfter?: number } } }>;
  const d = e?.response?.data?.error;
  return { code: d?.code, status: e?.response?.status, ...(d?.details || {}) };
}
