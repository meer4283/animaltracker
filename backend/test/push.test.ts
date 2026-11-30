// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * Push notifications without a real Firebase project:
 * device-token register / unregister, the test-push endpoint, and the worker
 * removing tokens FCM reports as dead. Needs the API running (no Firebase key set).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { handleNotification, pushProvider } from '../src/queues/consumers/notifications';
import { sendPush } from '../src/services/push';

const API = process.env.API_URL || 'http://localhost:4000';
const run = Date.now().toString(36);

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let a;
let b;
before(async () => {
  a = (await call('POST', '/api/auth/register', { name: 'Push A', email: `push.a.${run}@example.test`, password: 'Meadow42River' })).body;
  b = (await call('POST', '/api/auth/register', { name: 'Push B', email: `push.b.${run}@example.test`, password: 'Meadow42River' })).body;
  assert.ok(a.accessToken && b.accessToken);
});
after(() => prisma.$disconnect());

test('test-push explains what is missing: no phone, then no server key', async () => {
  const none = await call('POST', '/api/auth/me/test-push', null, a.accessToken);
  assert.equal(none.status, 400);
  assert.match(none.body.error.message, /No phone is registered/);

  const token = `fcm-token-a-${run}-xxxxxxxxxx`;
  assert.equal((await call('POST', '/api/auth/device-tokens', { token, platform: 'ANDROID' }, a.accessToken)).status, 201);
  const noKey = await call('POST', '/api/auth/me/test-push', null, a.accessToken);
  assert.equal(noKey.status, 503);
  assert.equal(noKey.body.error.code, 'PUSH_NOT_CONFIGURED');
});

test('logout unregisters only my own token', async () => {
  const token = `fcm-token-shared-${run}-xxxxxxxx`;
  await call('POST', '/api/auth/device-tokens', { token, platform: 'IOS' }, a.accessToken);
  // Someone else can't remove my phone.
  assert.equal((await call('DELETE', '/api/auth/device-tokens', { token }, b.accessToken)).status, 204);
  assert.ok(await prisma.deviceToken.findUnique({ where: { token } }));
  // I can.
  assert.equal((await call('DELETE', '/api/auth/device-tokens', { token }, a.accessToken)).status, 204);
  assert.equal(await prisma.deviceToken.findUnique({ where: { token } }), null);
});

test('without Firebase config, sendPush only logs', async () => {
  const r = await sendPush(['t1', 't1', 't2'], { title: 'x', body: 'y', data: {} });
  assert.deepEqual(r, { success: 0, dead: [], enabled: false });
});

test('worker pushes every notification and deletes dead tokens', async () => {
  const live = `fcm-live-${run}-xxxxxxxxxxxx`;
  const gone = `fcm-gone-${run}-xxxxxxxxxxxx`;
  await prisma.deviceToken.createMany({ data: [{ token: live, platform: 'ANDROID', userId: a.user.id }, { token: gone, platform: 'IOS', userId: a.user.id }] });
  const n = await prisma.notification.create({ data: { userId: a.user.id, type: 'REMINDER', title: 'Deworm the goats', body: 'Due today', data: { kind: 'TEST', from: 'reserved-key' } } });

  const original = pushProvider.send;
  let sent;
  pushProvider.send = async (tokens, msg) => {
    sent = { tokens, msg };
    return { success: 1, dead: [gone], enabled: true };
  };
  try {
    await handleNotification({ notificationId: n.id });
  } finally {
    pushProvider.send = original;
  }
  assert.ok(sent.tokens.includes(live) && sent.tokens.includes(gone), 'all of the user\'s phones get the push');
  assert.equal(sent.msg.title, 'Deworm the goats');
  assert.equal(sent.msg.data.notificationId, String(n.id));
  assert.equal(sent.msg.data.type, 'REMINDER');
  assert.ok(await prisma.deviceToken.findUnique({ where: { token: live } }));
  assert.equal(await prisma.deviceToken.findUnique({ where: { token: gone } }), null);
});
