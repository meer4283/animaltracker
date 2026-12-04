/**
 * Public "delete my account" page (Google Play asks for a web link where users
 * can delete their account without the app). Mounted at /account/delete.
 * Same rules as DELETE /api/auth/me: email + password, then everything goes.
 */
import express from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import env from '../config/env';
import { prisma } from '../lib/prisma';
import { AppError } from '../lib/errors';
import { esc } from '../services/email/templates';
import { deleteAccount } from '../services/accountDeletion';

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const page = (body: string, status = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Delete your ${esc(env.APP_NAME)} account</title>
<style>
body{font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif;background:#F5F5F0;color:#151513;margin:0;padding:32px 16px}
main{max-width:460px;margin:0 auto;background:#fff;border-radius:24px;padding:28px;border:1px solid #E6E6DF}
h1{font-size:26px;margin:0 0 12px}p,li{font-size:15px;line-height:1.55;color:#3A3A35}
label{display:block;font-size:13px;font-weight:600;color:#77776F;margin:14px 0 6px}
input[type=email],input[type=password]{width:100%;box-sizing:border-box;padding:14px;border-radius:14px;border:1px solid #DADAD2;font-size:16px;background:#F1F1EC}
.check{display:flex;gap:10px;align-items:flex-start;margin:16px 0}.check label{margin:0;font-weight:400;color:#3A3A35;font-size:14px}
button{width:100%;padding:15px;border:0;border-radius:999px;background:#C0392B;color:#fff;font-size:16px;font-weight:700;cursor:pointer}
.msg{padding:12px 14px;border-radius:14px;margin:0 0 14px;font-size:14px}.err{background:#FDE2E2;color:#8A1F1F}.ok{background:#DCF5E3;color:#1D5C33}
</style></head><body><main>${status}${body}</main></body></html>`;

const form = (email = '') => `
<h1>Delete your account</h1>
<p>This permanently deletes your ${esc(env.APP_NAME)} account. If you own a farm, it also deletes:</p>
<ul><li>animals, flocks and all their records</li><li>costs, stock, reminders and AI chats</li><li>photos, videos, receipts and uploaded guides</li></ul>
<p>Your team members lose access. On farms where you're a team member, the records you entered stay with the owner.</p>
<p>You can also do this in the app: <b>Profile → Delete account</b>.</p>
<form method="post" action="/account/delete" autocomplete="on">
<label for="email">Email</label><input id="email" name="email" type="email" required value="${esc(email)}" autocomplete="email">
<label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="current-password">
<div class="check"><input id="confirm" name="confirm" type="checkbox" value="yes" required><label for="confirm">I understand this can't be undone.</label></div>
<button type="submit">Delete my account</button>
</form>`;

router.get('/', (_req, res) => {
  res.type('html').send(page(form()));
});

router.post(
  '/',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: env.NODE_ENV === 'production' ? 10 : 200, standardHeaders: 'draft-7', legacyHeaders: false }),
  express.urlencoded({ extended: false, limit: '4kb' }),
  async (req, res, next) => {
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 191);
    const password = String(req.body?.password || '');
    const fail = (msg: string, code = 400) => res.status(code).type('html').send(page(form(email), `<div class="msg err">${esc(msg)}</div>`));
    try {
      if (req.body?.confirm !== 'yes') return fail('Tick the box to confirm.');
      const user = email ? await prisma.user.findUnique({ where: { email } }) : null;
      const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH); // same timing for unknown emails
      if (!user || !ok) return fail('Email or password is incorrect.', 401);
      await deleteAccount(user.id);
      return res.type('html').send(page(`<h1>Account deleted</h1><p>Your account and data were deleted. We sent a confirmation to your email.</p>`, '<div class="msg ok">Done.</div>'));
    } catch (err) {
      if (err instanceof AppError && err.status < 500) return fail(err.message, err.status);
      return next(err);
    }
  },
);

export default router;
