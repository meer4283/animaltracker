// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * Editing records, health/medicine costs reaching expenses, births that
 * register newborns, flocks (deaths, eggs, feed), recurring salaries, and
 * farm vs house purchases. Needs the API running.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { processRecurringExpenses, advance } from '../src/services/recurring';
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

let owner;
let goat;
let T;
const expensesFor = async (q) => (await call('GET', `/api/farm/expenses?${q}`, null, T)).body.items;

before(async () => {
  const reg = await call('POST', '/api/auth/register', { name: 'Extras Owner', email: `extras.${run}@example.test`, password: 'Meadow42River', farmName: 'Extras Farm' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  owner = reg.body;
  T = owner.accessToken;
  goat = (await call('POST', '/api/animals', { name: 'Rani', species: 'GOAT', gender: 'FEMALE', breed: 'Beetal' }, T)).body.animal;
});
after(async () => {
  await closeRabbit();
  await prisma.$disconnect();
});

test('health record cost becomes a VET expense that follows edits and deletes', async () => {
  const hr = await call('POST', `/api/animals/${goat.id}/health`, { type: 'ILLNESS', title: 'Bloat', cost: 1500, vetName: 'Dr. Aslam' }, T);
  assert.equal(hr.status, 201);
  let [e] = await expensesFor(`animalId=${goat.id}&category=VET`);
  assert.equal(e.amount, 1500);
  assert.equal(e.vendor, 'Dr. Aslam');
  assert.equal(e.sourceType, 'health_record');

  // Editing the cost in Expenses is refused; on the record it works.
  const locked = await call('PATCH', `/api/farm/expenses/${e.id}`, { amount: 10 }, T);
  assert.equal(locked.status, 409);
  assert.match(locked.body.error.message, /health record/);
  assert.equal((await call('PATCH', `/api/farm/expenses/${e.id}`, { paidById: owner.user.id }, T)).status, 200);

  await call('PATCH', `/api/animals/${goat.id}/health/${hr.body.record.id}`, { cost: 1800, title: 'Bloat treated' }, T);
  [e] = await expensesFor(`animalId=${goat.id}&category=VET`);
  assert.equal(e.amount, 1800);
  assert.match(e.description, /Bloat treated/);

  await call('DELETE', `/api/animals/${goat.id}/health/${hr.body.record.id}`, null, T);
  assert.equal((await expensesFor(`animalId=${goat.id}&category=VET`)).length, 0);
});

test('medicine course cost becomes a MEDICINE expense (not when taken from stock)', async () => {
  const med = await call('POST', `/api/animals/${goat.id}/medications`, { name: 'Oxytet LA', dosage: '5 ml', intervalHours: 24, totalDoses: 3, cost: 650 }, T);
  assert.equal(med.status, 201);
  let list = await expensesFor(`animalId=${goat.id}&category=MEDICINE`);
  assert.equal(list.length, 1);
  assert.equal(list[0].amount, 650);
  await call('PATCH', `/api/animals/${goat.id}/medications/${med.body.medication.id}`, { cost: 700, name: 'Oxytetracycline LA' }, T);
  list = await expensesFor(`animalId=${goat.id}&category=MEDICINE`);
  assert.equal(list[0].amount, 700);
  await call('DELETE', `/api/animals/${goat.id}/medications/${med.body.medication.id}`, null, T);
  assert.equal((await expensesFor(`animalId=${goat.id}&category=MEDICINE`)).length, 0);
});

test('weights, breeding events and notes can be edited', async () => {
  const w = (await call('POST', `/api/animals/${goat.id}/weights`, { weightKg: 30 }, T)).body.record;
  const edited = await call('PATCH', `/api/animals/${goat.id}/weights/${w.id}`, { weightKg: 32.5, note: 'Re-weighed' }, T);
  assert.equal(edited.status, 200);
  assert.equal((await call('GET', `/api/animals/${goat.id}`, null, T)).body.animal.currentWeightKg, 32.5);

  const ev = (await call('POST', `/api/animals/${goat.id}/reproduction`, { eventType: 'NATURAL_MATING', sireInfo: 'Village buck' }, T)).body.record;
  const fixed = await call('PATCH', `/api/animals/${goat.id}/reproduction/${ev.id}`, { sireInfo: 'Teddy buck', eventDate: new Date(Date.now() - 10 * 86400000).toISOString() }, T);
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.record.sireInfo, 'Teddy buck');

  const note = (await call('POST', `/api/animals/${goat.id}/timeline`, { title: 'Moved to pen 2' }, T)).body.activity;
  const n2 = await call('PATCH', `/api/animals/${goat.id}/timeline/${note.id}`, { title: 'Moved to pen 3', type: 'FEEDING' }, T);
  assert.equal(n2.status, 200);
  assert.equal(n2.body.activity.title, 'Moved to pen 3');
});

test('a birth registers each newborn with its mother, sire and birth weight', async () => {
  const buck = (await call('POST', '/api/animals', { name: 'Teddy', species: 'GOAT', gender: 'MALE' }, T)).body.animal;
  const birth = await call(
    'POST',
    `/api/animals/${goat.id}/reproduction`,
    {
      eventType: 'BIRTH',
      sireId: buck.id,
      offspring: [
        { name: 'Rani kid 1', gender: 'FEMALE', weightKg: 3.2, tagNumber: `K1-${run}` },
        { name: 'Rani kid 2', gender: 'MALE', weightKg: 2.9 },
      ],
    },
    T,
  );
  assert.equal(birth.status, 201, JSON.stringify(birth.body));
  assert.equal(birth.body.record.offspringCount, 2);
  assert.equal(birth.body.offspring.length, 2);
  const kid = (await call('GET', `/api/animals/${birth.body.offspring[0].id}`, null, T)).body.animal;
  assert.equal(kid.damId, goat.id);
  assert.equal(kid.sireId, buck.id);
  assert.equal(kid.species, 'GOAT');
  assert.equal(kid.breed, 'Beetal');
  assert.equal(kid.acquisitionType, 'BORN_ON_FARM');
  assert.equal(kid.currentWeightKg, 3.2);

  // A duplicate tag rolls the whole birth back.
  const dup = await call('POST', `/api/animals/${goat.id}/reproduction`, { eventType: 'BIRTH', offspring: [{ name: 'Clone', tagNumber: `K1-${run}` }] }, T);
  assert.equal(dup.status, 409);
});

test('flocks: purchase cost, deaths, eggs, feed from stock, undo and mortality alert', async () => {
  const created = await call('POST', '/api/flocks', { name: 'Layer shed A', birdType: 'Golden layers', startCount: 200, purchaseCost: 60000 }, T);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const flock = created.body.flock;
  assert.equal(flock.currentCount, 200);
  const purchase = await expensesFor(`flockId=${flock.id}`);
  assert.equal(purchase[0].amount, 60000);
  assert.equal(purchase[0].category, 'ANIMAL_PURCHASE');

  const feed = (await call('POST', '/api/farm/items', { name: `Layer mash ${run}`, category: 'FEED', unit: 'kg', initial: { quantity: 100, totalCost: 10000 } }, T)).body.item;
  const fed = await call('POST', `/api/flocks/${flock.id}/events`, { type: 'FEED', itemId: feed.id, quantity: 12 }, T);
  assert.equal(fed.status, 201, JSON.stringify(fed.body));
  assert.equal(fed.body.event.cost, 1200);
  assert.equal((await call('GET', `/api/farm/items/${feed.id}`, null, T)).body.item.quantity, 88);

  await call('POST', `/api/flocks/${flock.id}/events`, { type: 'EGGS', count: 150, broken: 4 }, T);
  const died = await call('POST', `/api/flocks/${flock.id}/events`, { type: 'DIED', count: 5, cause: 'Heat stress' }, T);
  assert.equal(died.body.flock.currentCount, 195);
  assert.equal(died.body.flock.stats.eggsToday, 150);
  assert.equal(died.body.flock.stats.died, 5);
  // Started today: 150 eggs from 195 birds over 1 day, not averaged over a week.
  assert.equal(died.body.flock.stats.layRate7dPct, 76.9);

  const tooMany = await call('POST', `/api/flocks/${flock.id}/events`, { type: 'SOLD', count: 500 }, T);
  assert.equal(tooMany.status, 400);

  // 5 deaths of 200 in a day (> 1%) alerts the farm.
  const alert = await prisma.notification.findFirst({ where: { userId: owner.user.id, type: 'HEALTH_ALERT', title: { contains: 'Layer shed A' } } });
  assert.ok(alert, 'mortality alert sent');

  const detail = (await call('GET', `/api/flocks/${flock.id}`, null, T)).body;
  assert.equal(detail.eggsDaily.length, 14);
  assert.equal(detail.eggsDaily[13].eggs, 150);
  assert.deepEqual(detail.deathCauses[0], { cause: 'Heat stress', count: 5 });

  // Undo the feed: stock goes back.
  const r = await call('DELETE', `/api/flocks/${flock.id}/events/${fed.body.event.id}`, null, T);
  assert.equal(r.status, 200);
  assert.equal((await call('GET', `/api/farm/items/${feed.id}`, null, T)).body.item.quantity, 100);
  // Undo a death: headcount comes back.
  const back = await call('DELETE', `/api/flocks/${flock.id}/events/${died.body.event.id}`, null, T);
  assert.equal(back.body.flock.currentCount, 200);
});

test('recurring salary: reminder before the due date, pay records an expense and moves on', async () => {
  const due = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const created = await call('POST', '/api/farm/recurring', { title: 'Caretaker salary', payee: 'Ahmed', amount: 25000, nextDueDate: due, remindDaysBefore: 2 }, T);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const r = created.body.recurring;
  assert.equal(r.category, 'LABOR');
  assert.equal(r.isUpcoming, true);

  await processRecurringExpenses();
  const reminder = await prisma.notification.findFirst({ where: { userId: owner.user.id, type: 'REMINDER', title: { contains: 'Caretaker salary' } } });
  assert.ok(reminder, 'reminder sent');
  await processRecurringExpenses(); // no duplicate for the same due date
  assert.equal(await prisma.notification.count({ where: { userId: owner.user.id, title: { contains: 'Caretaker salary' } } }), 1);

  const paid = await call('POST', `/api/farm/recurring/${r.id}/pay`, {}, T);
  assert.equal(paid.status, 201);
  assert.equal(paid.body.expense.amount, 25000);
  assert.equal(paid.body.recurring.nextDueDate.slice(0, 10), advance(new Date(`${due}T00:00:00Z`), 'MONTHLY').toISOString().slice(0, 10));
  const labour = await expensesFor('category=LABOR');
  assert.equal(labour[0].vendor, 'Ahmed');
  // Payments are normal expenses: they can be corrected.
  assert.equal((await call('PATCH', `/api/farm/expenses/${labour[0].id}`, { amount: 24000 }, T)).status, 200);
});

test('auto-record adds the expense on the due date by itself', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const r = (await call('POST', '/api/farm/recurring', { title: 'Shed rent', category: 'UTILITIES', amount: 5000, nextDueDate: today, autoRecord: true }, T)).body.recurring;
  await processRecurringExpenses();
  const rent = await expensesFor('category=UTILITIES');
  assert.equal(rent.length, 1);
  const after = (await call('GET', '/api/farm/recurring', null, T)).body.items.find((x) => x.id === r.id);
  assert.ok(after.daysUntilDue > 0, 'moved to next period');
});

test('month-end dates stay sensible', () => {
  assert.equal(advance(new Date('2026-01-31T00:00:00Z'), 'MONTHLY').toISOString().slice(0, 10), '2026-02-28');
  assert.equal(advance(new Date('2026-02-28T00:00:00Z'), 'MONTHLY', 31).toISOString().slice(0, 10), '2026-03-31');
  assert.equal(advance(new Date('2026-03-01T00:00:00Z'), 'WEEKLY').toISOString().slice(0, 10), '2026-03-08');
});

test('house purchases are kept apart from the farm', async () => {
  const item = await call('POST', '/api/farm/items', { name: `Rice ${run}`, category: 'HOUSEHOLD', scope: 'HOUSE', unit: 'kg', initial: { quantity: 20, totalCost: 4000 } }, T);
  assert.equal(item.status, 201, JSON.stringify(item.body));
  assert.equal(item.body.item.scope, 'HOUSE');
  const house = await expensesFor('scope=HOUSE');
  assert.equal(house.length, 1);
  assert.equal(house[0].category, 'HOUSEHOLD');
  assert.ok((await expensesFor('scope=FARM')).every((e) => e.scope === 'FARM'));
  const summary = (await call('GET', '/api/farm/summary?period=month', null, T)).body;
  assert.equal(summary.totals.house, 4000);
  assert.ok(summary.totals.farm > 0);
  const houseItems = (await call('GET', '/api/farm/items?scope=HOUSE', null, T)).body.items;
  assert.deepEqual(houseItems.map((i) => i.name), [`Rice ${run}`]);
});
