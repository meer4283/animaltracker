// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * Sign-ins last at least a year, and every refresh starts a new year, so a
 * phone that opens the app now and then stays signed in. Needs the API running.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { prisma } from '../src/lib/prisma';
import env from '../src/config/env';
import { close as closeRabbit } from '../src/lib/rabbitmq';

const API = process.env.API_URL || 'http://localhost:4000';
const DAY = 86400000;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const post = async (path, body) => {
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
after(async () => {
  await closeRabbit();
  await prisma.$disconnect();
});

test('refresh tokens last at least a year and slide forward on refresh', async () => {
  assert.ok(env.JWT_REFRESH_EXPIRES_DAYS >= 365, 'config never goes below a year');
  const reg = await post('/api/auth/register', { name: 'Year Long', email: `year.${Date.now().toString(36)}@example.test`, password: 'Meadow42River' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const first = await prisma.refreshToken.findUnique({ where: { tokenHash: sha(reg.body.refreshToken) } });
  assert.ok(first.expiresAt.getTime() - Date.now() > 364 * DAY, `expires ${first.expiresAt.toISOString()}`);

  const r = await post('/api/auth/refresh', { refreshToken: reg.body.refreshToken });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.id, reg.body.user.id, 'refresh returns the user (used when switching accounts)');
  const next = await prisma.refreshToken.findUnique({ where: { tokenHash: sha(r.body.refreshToken) } });
  assert.ok(next.expiresAt >= first.expiresAt, 'a refresh starts a new year');
  assert.ok((await prisma.refreshToken.findUnique({ where: { id: first.id } })).revokedAt, 'old token rotated out');
});
