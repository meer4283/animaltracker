// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * End-to-end: weather endpoints and the per-animal assistant.
 * Needs the API running, the seeded demo data, and internet access to
 * Open-Meteo (tests that need it are skipped if it is unreachable).
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000';
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const login = async (email, password) => (await call('POST', '/api/auth/login', { email, password })).body;

let demo;
let ali;
let online = true;
before(async () => {
  demo = await login('demo@animaltracker.app', 'Demo1234');
  ali = await login('ali@animaltracker.app', 'Demo1234');
  assert.ok(demo?.accessToken && ali?.accessToken, 'run npm run db:seed first');
  online = await fetch('https://api.open-meteo.com/v1/forecast?latitude=0&longitude=0&current=temperature_2m').then((r) => r.ok).catch(() => false);
});

test('farm location: validation and geocoding', async (t) => {
  const half = await call('PATCH', '/api/auth/me', { farmLatitude: 31.5 }, demo.accessToken);
  assert.equal(half.status, 400);
  const bad = await call('PATCH', '/api/auth/me', { farmLatitude: 120, farmLongitude: 10 }, demo.accessToken);
  assert.equal(bad.status, 400);
  if (!online) return t.skip('Open-Meteo unreachable');
  const geo = await call('GET', '/api/weather/geocode?q=Lahore', null, demo.accessToken);
  assert.equal(geo.status, 200);
  assert.match(geo.body.items[0].label, /Lahore/);
  assert.equal(typeof geo.body.items[0].latitude, 'number');
});

test('herd weather for the owner and for a team member', async (t) => {
  if (!online) return t.skip('Open-Meteo unreachable');
  const me = await call('GET', '/api/weather', null, demo.accessToken);
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.match(me.body.location.name, /Lahore/);
  assert.equal(me.body.days.length, 7);
  assert.ok(me.body.days[0].thiMax != null);
  assert.ok(['NONE', 'MILD', 'MODERATE', 'SEVERE', 'EMERGENCY'].includes(me.body.peak.level));
  assert.ok(me.body.advice.length >= 1);
  assert.ok(me.body.headline.length > 10);
  assert.ok(me.body.species.some((s) => s.species === 'COW'));
  assert.equal(me.body.canEditLocation, true);
  assert.equal(typeof me.body.current.temp, 'number');

  // Ali has no location of his own, so he sees the demo farm he belongs to.
  const member = await call('GET', '/api/weather', null, ali.accessToken);
  assert.equal(member.status, 200);
  assert.equal(member.body.herdOwner.id, demo.user.id);
  assert.equal(member.body.canEditLocation, false);
  assert.ok(member.body.herds.length >= 2);

  // A stranger can't read the demo herd's weather.
  const other = await call('POST', '/api/auth/register', { name: 'Weather Stranger', email: `ws${Date.now()}@example.test`, password: 'Meadow42River' });
  const denied = await call('GET', `/api/weather?ownerId=${demo.user.id}`, null, other.body.accessToken);
  assert.equal(denied.status, 404);
  const none = await call('GET', '/api/weather', null, other.body.accessToken);
  assert.equal(none.body.location, null);
});

test('AI weather plan needs an AI provider', async () => {
  const plan = await call('GET', '/api/weather/plan', null, demo.accessToken);
  assert.equal(plan.status, 200);
  const experts = await call('GET', '/api/ai/experts', null, demo.accessToken);
  if (!experts.body.enabled) {
    assert.equal((await call('POST', '/api/weather/plan', {}, demo.accessToken)).status, 503);
  }
  assert.ok(experts.body.items.some((e) => e.key === 'CARETAKER' && e.perAnimal));
});

test('per-animal assistant: brief, suggestions, access control', async () => {
  const animals = await call('GET', '/api/animals?status=ALL', null, demo.accessToken);
  const bella = animals.body.items.find((a) => a.name === 'Bella');
  assert.ok(bella);
  // The seeded course runs out a few days after seeding; start one so the brief always has a medicine.
  const course = await call('POST', `/api/animals/${bella.id}/medications`, { name: 'Test multivitamin', dosage: '5 ml', intervalHours: 24, totalDoses: 3 }, demo.accessToken);
  assert.equal(course.status, 201, JSON.stringify(course.body));
  const res = await call('GET', `/api/ai/animals/${bella.id}/assistant`, null, demo.accessToken);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { brief } = res.body;
  assert.ok(['GOOD', 'WATCH', 'ACTION'].includes(brief.status));
  assert.match(brief.headline, /Bella/);
  assert.ok(brief.priorities.length >= 2);
  assert.ok(brief.priorities.some((p) => p.kind === 'MEDICINE'), 'Bella is on an active course');
  assert.ok(brief.suggestedQuestions.length >= 2);
  assert.ok(brief.suggestedQuestions.every((q) => q.endsWith('?') || q.endsWith('.')));
  await call('DELETE', `/api/animals/${bella.id}/medications/${course.body.medication.id}`, null, demo.accessToken);

  // Team member (editor) gets the same assistant; outsiders don't.
  const member = await call('GET', `/api/ai/animals/${bella.id}/assistant`, null, ali.accessToken);
  assert.equal(member.status, 200);
  const other = await call('POST', '/api/auth/register', { name: 'Brief Stranger', email: `bs${Date.now()}@example.test`, password: 'Meadow42River' });
  const denied = await call('GET', `/api/ai/animals/${bella.id}/assistant`, null, other.body.accessToken);
  assert.equal(denied.status, 400);

  if (!res.body.aiEnabled) {
    assert.equal((await call('POST', `/api/ai/animals/${bella.id}/brief`, {}, demo.accessToken)).status, 503);
  }
});
