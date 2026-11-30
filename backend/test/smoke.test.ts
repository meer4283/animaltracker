// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * End-to-end smoke test against a running API (npm run dev + npm run worker).
 *   API_URL=http://localhost:4000 npm test
 * Uses the seeded demo account and creates its own throwaway animal.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000';
let token;
let refreshToken;
// Animals created here are deleted even when an assertion fails mid-test.
const createdAnimals = [];
after(async () => {
  for (const id of createdAnimals) await call('DELETE', `/api/animals/${id}`).catch(() => {});
});

async function call(method, path, body, { auth = true, form } = {}) {
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${token}`;
  if (body && !form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test('auth: register validation, login, refresh rotation and reuse detection', async () => {
  const bad = await call('POST', '/api/auth/register', { name: 'x', email: 'nope', password: 'short' }, { auth: false });
  assert.equal(bad.status, 400);

  const wrong = await call('POST', '/api/auth/login', { email: 'demo@animaltracker.app', password: 'wrong-pass1' }, { auth: false });
  assert.equal(wrong.status, 401);

  const login = await call('POST', '/api/auth/login', { email: 'demo@animaltracker.app', password: 'Demo1234' }, { auth: false });
  assert.equal(login.status, 200);
  token = login.body.accessToken;
  const first = login.body.refreshToken;

  const r1 = await call('POST', '/api/auth/refresh', { refreshToken: first }, { auth: false });
  assert.equal(r1.status, 200);
  // Re-using the rotated token must fail and revoke the family.
  const reuse = await call('POST', '/api/auth/refresh', { refreshToken: first }, { auth: false });
  assert.equal(reuse.status, 401);
  const afterReuse = await call('POST', '/api/auth/refresh', { refreshToken: r1.body.refreshToken }, { auth: false });
  assert.equal(afterReuse.status, 401);

  const again = await call('POST', '/api/auth/login', { email: 'demo@animaltracker.app', password: 'Demo1234' }, { auth: false });
  token = again.body.accessToken;
  refreshToken = again.body.refreshToken;
  assert.equal((await call('GET', '/api/auth/me')).body.user.email, 'demo@animaltracker.app');
  assert.equal((await call('GET', '/api/animals', null, { auth: false })).status, 401);
});

test('animals, weights, growth, health, reproduction, medications, photos, timeline', async () => {
  const tag = `T-${Date.now()}`;
  const created = await call('POST', '/api/animals', {
    name: 'Smoke Heifer', tagNumber: tag, species: 'COW', gender: 'FEMALE', breed: 'Sahiwal',
    dateOfBirth: '2024-03-01', purchaseDate: '2026-05-01', purchasePrice: 900, purchaseCurrency: 'USD', purchaseWeightKg: 210,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.animal.id;
  createdAnimals.push(id);
  assert.equal(created.body.animal.purchasePrice, 900); // Decimal serialized as number

  const dup = await call('POST', '/api/animals', { name: 'Dup', tagNumber: tag, species: 'COW' });
  assert.equal(dup.status, 409);

  for (const [date, kg] of [['2026-06-01', 228], ['2026-07-01', 245], ['2026-08-15', 262], ['2026-10-01', 280]]) {
    assert.equal((await call('POST', `/api/animals/${id}/weights`, { weightKg: kg, recordedAt: date })).status, 201);
  }
  const growth = await call('GET', `/api/animals/${id}/weights/growth`);
  assert.equal(growth.status, 200);
  assert.equal(growth.body.summary.currentKg, 280);
  assert.equal(growth.body.summary.totalGainKg, 70);
  assert.ok(growth.body.months.some((m) => m.month === '2026-09' && m.weightKg === null), 'gap month present');

  const detail = await call('GET', `/api/animals/${id}`);
  assert.equal(detail.body.animal.currentWeightKg, 280);
  assert.ok(detail.body.stats.growth.avgDailyGainKg > 0);

  const health = await call('POST', `/api/animals/${id}/health`, {
    type: 'VACCINATION', title: 'HS vaccine', nextDueDate: '2027-05-01', temperatureC: 38.6,
  });
  assert.equal(health.status, 201);

  const repro = await call('POST', `/api/animals/${id}/reproduction`, { eventType: 'INSEMINATION', eventDate: new Date().toISOString(), sireInfo: 'Bull #7' });
  assert.equal(repro.status, 201);
  assert.ok(repro.body.record.expectedDueDate, 'due date auto-calculated');
  const reproList = await call('GET', `/api/animals/${id}/reproduction`);
  assert.equal(reproList.body.summary.status, 'SERVED');

  const med = await call('POST', `/api/animals/${id}/medications`, {
    name: 'Oxytetracycline', dosage: '10 mg/kg', route: 'INJECTION_IM', intervalHours: 12, totalDoses: 4, withdrawalDays: 28,
  });
  assert.equal(med.status, 201);
  assert.equal(med.body.doses.length, 4);
  const dose = med.body.doses[0];
  const given = await call('PATCH', `/api/animals/${id}/medications/${med.body.medication.id}/doses/${dose.id}`, { status: 'TAKEN' });
  assert.equal(given.body.dose.status, 'TAKEN');
  const meds = await call('GET', `/api/animals/${id}/medications`);
  assert.equal(meds.body.items[0].stats.taken, 1);
  assert.equal(meds.body.items[0].inWithdrawal, true);

  // 1x1 PNG
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const form = new FormData();
  form.append('photo', new Blob([png], { type: 'image/png' }), 'p.png');
  form.append('caption', 'Smoke photo');
  const photo = await call('POST', `/api/animals/${id}/photos`, null, { form });
  assert.equal(photo.status, 201, JSON.stringify(photo.body));
  // Fetch through API_URL: PUBLIC_BASE_URL may be a LAN address this machine no longer has.
  const img = await fetch(photo.body.photo.url.replace(/^https?:\/\/[^/]+/, API));
  assert.equal(img.status, 200);

  const timeline = await call('GET', `/api/animals/${id}/timeline?limit=50`);
  const types = new Set(timeline.body.items.map((a) => a.type));
  for (const t of ['PURCHASE', 'WEIGHT', 'HEALTH', 'REPRODUCTION', 'MEDICATION', 'DOSE', 'PHOTO']) assert.ok(types.has(t), `timeline has ${t}`);

  const dash = await call('GET', '/api/dashboard');
  assert.equal(dash.status, 200);
  assert.ok(dash.body.totals.active >= 1);
  const upcoming = await call('GET', '/api/doses/upcoming?hours=48');
  assert.ok(upcoming.body.items.length >= 1);

  // Another user cannot see this animal.
  const other = await call('POST', '/api/auth/register', { name: 'Other User', email: `o${Date.now()}@ex.com`, password: 'Passw0rd!' }, { auth: false });
  const mine = token;
  token = other.body.accessToken;
  assert.equal((await call('GET', `/api/animals/${id}`)).status, 404);
  token = mine;

  assert.equal((await call('DELETE', `/api/animals/${id}`)).status, 204);
});

test('weight-loss alert flows through RabbitMQ worker', async () => {
  const created = await call('POST', '/api/animals', { name: 'Alert Goat', species: 'GOAT', gender: 'FEMALE', purchaseWeightKg: 30, purchaseDate: new Date(Date.now() - 10 * 86400000).toISOString() });
  const id = created.body.animal.id;
  await call('POST', `/api/animals/${id}/weights`, { weightKg: 26 });
  let alert;
  for (let i = 0; i < 20 && !alert; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    const n = await call('GET', '/api/notifications?unread=true');
    alert = n.body.items.find((x) => x.type === 'WEIGHT_ALERT' && x.animalId === id);
  }
  assert.ok(alert, 'WEIGHT_ALERT notification created by worker');
  await call('DELETE', `/api/animals/${id}`);
});

test('ai: experts list works; chat returns 503 when no API key', async () => {
  const experts = await call('GET', '/api/ai/experts');
  assert.equal(experts.status, 200);
  assert.ok(experts.body.items.find((e) => e.key === 'GYNECOLOGIST'));
  assert.deepEqual(experts.body.providers.map((p) => p.key), ['anthropic', 'openai']);
  const badProvider = await call('POST', '/api/ai/conversations', { expert: 'GENERAL_VET', message: 'Hi', provider: 'nope' });
  // With no API key configured the AI gate answers 503 before validation runs.
  assert.equal(badProvider.status, experts.body.enabled ? 400 : 503);
  if (!experts.body.enabled) {
    const chat = await call('POST', '/api/ai/conversations', { expert: 'GENERAL_VET', message: 'Hello' });
    assert.equal(chat.status, 503);
  }
  await call('POST', '/api/auth/logout', { refreshToken }, { auth: false });
});
