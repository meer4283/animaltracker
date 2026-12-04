// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * Smart daily routine: alarm times from sunrise and heat/cold, timezone
 * maths, accepting suggestions as daily alarms, "Done" on a repeating
 * alarm, and the user's ringtone setting. Needs the API running.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { _ruleSuggestions, nextAt, localHHMM } from '../src/services/routine';
import { sendDueReminders } from '../src/jobs/scheduler';
import { close as closeRabbit } from '../src/lib/rabbitmq';

const API = process.env.API_URL || 'http://localhost:4000';
const run = Date.now().toString(36);

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let T;
let me;
before(async () => {
  const reg = await call('POST', '/api/auth/register', { name: 'Routine Owner', email: `routine.${run}@example.test`, password: 'Meadow42River' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  T = reg.body.accessToken;
  me = reg.body.user;
});
after(async () => {
  await closeRabbit();
  await prisma.$disconnect();
});

const day = (over) => ({
  date: '2026-06-10', sunrise: '2026-06-10T05:10', sunset: '2026-06-10T19:20', tempMin: 16, tempMax: 26, feelsMin: 16, feelsMax: 26,
  thiMax: 68, nightThiMin: 60, precipMm: 0, precipProb: 0, windMax: 10, gustMax: 15, condition: 'Clear', ...over,
});
const facts = (days, extra = {}) => ({
  owner: { id: 1 },
  location: { name: 'Test farm' },
  tz: 'Asia/Karachi',
  animals: [
    { id: 1, name: 'Rani', species: 'GOAT', dateOfBirth: '2022-01-01', dueInDays: 3 },
    { id: 2, name: 'Kid', species: 'GOAT', dateOfBirth: new Date(Date.now() - 20 * 86400000).toISOString() },
  ],
  flocks: [{ id: 1, name: 'Desi shed', species: 'POULTRY', purpose: 'LAYERS', currentCount: 40 }],
  milking: [{ id: 1, name: 'Rani', species: 'GOAT' }],
  days,
  ...extra,
});
const byKey = (r) => Object.fromEntries(r.items.map((i) => [i.key, i]));

test('morning feed follows sunrise: earlier in heat, later in cold', () => {
  const mild = byKey(_ruleSuggestions(facts([day()])));
  assert.equal(mild['morning-feed'].time, '05:45'); // sunrise 05:10 + 30 → rounded to 15 min
  assert.equal(mild['morning-feed'].priority, 'HIGH');
  assert.ok(!mild['midday-water'], 'no midday water check on a mild day');

  const hot = byKey(_ruleSuggestions(facts([day({ thiMax: 86, nightThiMin: 80, feelsMax: 44, tempMax: 41 })])));
  assert.equal(hot['morning-feed'].time, '05:15'); // right at sunrise
  assert.match(hot['morning-feed'].why, /heat stress/i);
  assert.ok(hot['midday-water'], 'heat adds a midday water & shade check');
  assert.equal(hot['eggs-morning'].time, '10:00');

  const cold = byKey(_ruleSuggestions(facts([day({ sunrise: '2026-01-10T07:05', sunset: '2026-01-10T17:20', feelsMin: -6, tempMin: -3, feelsMax: 4, thiMax: 40 })])));
  assert.equal(cold['morning-feed'].time, '08:00'); // waits an hour for the sun
  assert.match(cold['morning-feed'].message, /lukewarm water/);
  assert.equal(cold['eggs-afternoon'].time, '16:00'); // before the 17:20 sunset
});

test('the routine fits what is on the farm', () => {
  const r = byKey(_ruleSuggestions(facts([day()])));
  for (const k of ['morning-feed', 'evening-feed', 'morning-milking', 'evening-milking', 'eggs-morning', 'eggs-afternoon', 'birth-watch', 'young-stock', 'lock-up', 'weekly-weigh']) {
    assert.ok(r[k], `${k} suggested`);
  }
  assert.match(r['birth-watch'].message, /Rani \(due in 3 d\)/);
  assert.equal(r['weekly-weigh'].repeatDays, 7);
  // Nothing to milk, no layers, nobody due: those alarms aren't suggested.
  const plain = byKey(_ruleSuggestions(facts([day()], { milking: [], flocks: [], animals: [{ id: 9, name: 'Moti', species: 'COW' }] })));
  assert.ok(!plain['morning-milking'] && !plain['eggs-morning'] && !plain['birth-watch'] && !plain['lock-up']);
  assert.ok(plain['morning-feed']);
  // Sorted by time of day.
  const times = _ruleSuggestions(facts([day()])).items.map((i) => i.time);
  assert.deepEqual(times, [...times].sort());
});

test('local farm time to UTC and back', () => {
  const now = new Date('2026-12-05T00:00:00Z'); // 05:00 in Karachi (UTC+5)
  assert.equal(nextAt('07:15', 'Asia/Karachi', now).toISOString(), '2026-12-05T02:15:00.000Z');
  assert.equal(nextAt('04:00', 'Asia/Karachi', now).toISOString(), '2026-12-05T23:00:00.000Z'); // already passed → tomorrow
  // Daylight saving: London 07:00 is 06:00Z in summer, 07:00Z in winter.
  assert.equal(nextAt('07:00', 'Europe/London', new Date('2026-07-01T00:00:00Z')).toISOString(), '2026-07-01T06:00:00.000Z');
  assert.equal(nextAt('07:00', 'Europe/London', new Date('2026-12-01T00:00:00Z')).toISOString(), '2026-12-01T07:00:00.000Z');
  assert.equal(localHHMM(new Date('2026-12-05T02:15:00Z'), 'Asia/Karachi'), '07:15');
});

test('suggestions become daily alarms; accepting again moves them', async () => {
  const goat = await call('POST', '/api/animals', { name: 'Chandni', species: 'GOAT', gender: 'FEMALE' }, T);
  assert.equal(goat.status, 201);
  const s = await call('GET', '/api/reminders/suggestions?tz=Asia/Karachi&ai=false', null, T);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.timezone, 'Asia/Karachi'); // no farm location: the phone's timezone
  const feed = s.body.items.find((i) => i.key === 'morning-feed');
  assert.equal(feed.time, '06:30'); // assumed 06:00 sunrise + 30
  assert.equal(feed.reminderId, null);

  const acc = await call('POST', '/api/reminders/suggestions/accept', { timezone: 'Asia/Karachi', items: [{ ...feed, time: '06:45' }] }, T);
  assert.equal(acc.status, 201, JSON.stringify(acc.body));
  const r = acc.body.items[0];
  assert.equal(r.source, 'ROUTINE');
  assert.equal(r.routineKey, 'morning-feed');
  assert.equal(r.repeatDays, 1);
  assert.equal(localHHMM(new Date(r.dueAt), 'Asia/Karachi'), '06:45');

  const again = await call('GET', '/api/reminders/suggestions?tz=Asia/Karachi&ai=false', null, T);
  const marked = again.body.items.find((i) => i.key === 'morning-feed');
  assert.equal(marked.reminderId, r.id);
  assert.equal(marked.currentTime, '06:45');
  assert.equal(marked.outdated, false); // 15 min off is fine

  // Accepting the same key moves the alarm instead of adding a second one.
  await call('POST', '/api/reminders/suggestions/accept', { timezone: 'Asia/Karachi', items: [{ ...feed, time: '07:30' }] }, T);
  const mine = await prisma.reminder.findMany({ where: { userId: me.id, routineKey: 'morning-feed', status: 'PENDING' } });
  assert.equal(mine.length, 1);
  assert.equal(localHHMM(mine[0].dueAt, 'Asia/Karachi'), '07:30');
  const moved = (await call('GET', '/api/reminders/suggestions?tz=Asia/Karachi&ai=false', null, T)).body.items.find((i) => i.key === 'morning-feed');
  assert.equal(moved.outdated, true); // an hour off today's best time

  const bad = await call('POST', '/api/reminders/suggestions/accept', { timezone: 'Asia/Karachi', items: [{ ...feed, time: '25:00' }] }, T);
  assert.equal(bad.status, 400);
});

test('"Done" on a daily alarm moves it to the next day; ringing keeps it going', async () => {
  const r = await prisma.reminder.findFirst({ where: { userId: me.id, routineKey: 'morning-feed', status: 'PENDING' } });
  const done = await call('PATCH', `/api/reminders/${r.id}`, { status: 'DONE' }, T);
  assert.equal(done.body.rolledOver, true);
  assert.equal(done.body.reminder.status, 'PENDING');
  assert.equal(new Date(done.body.reminder.dueAt).getTime() - r.dueAt.getTime(), 86400000);

  // When it rings, it's marked done and tomorrow's alarm is created with the same routine key.
  await prisma.reminder.update({ where: { id: r.id }, data: { dueAt: new Date(Date.now() - 1000) } });
  await sendDueReminders();
  assert.equal((await prisma.reminder.findUnique({ where: { id: r.id } })).status, 'DONE');
  const next = await prisma.reminder.findFirst({ where: { userId: me.id, routineKey: 'morning-feed', status: 'PENDING' } });
  assert.ok(next && next.id !== r.id);
  assert.equal(next.source, 'ROUTINE');
  assert.ok(next.dueAt.getTime() > Date.now());
});

test('ringtone and alarm style are saved on the user', async () => {
  assert.equal(me.alarmSound, 'farm_bell');
  assert.equal(me.alarmMode, 'ALARM');
  const u = await call('PATCH', '/api/auth/me', { alarmSound: 'morning', alarmMode: 'NOTIFICATION' }, T);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.equal(u.body.user.alarmSound, 'morning');
  assert.equal(u.body.user.alarmMode, 'NOTIFICATION');
  assert.equal((await call('PATCH', '/api/auth/me', { alarmSound: 'air_horn' }, T)).status, 400);
});
