// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * End-to-end: farm stock, multi-animal usage, costs, expenses, permissions,
 * medicine doses taken from stock. Needs the API running.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000';
const run = Date.now().toString(36);
async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} != ${b}`);

let owner;
let animals = [];
let bottle;
before(async () => {
  const reg = await call('POST', '/api/auth/register', { name: 'Cost Owner', email: `cost.${run}@example.test`, password: 'Meadow42River', farmName: 'Cost Farm' });
  assert.equal(reg.status, 201);
  owner = reg.body;
  await call('PATCH', '/api/auth/me', { currency: 'pkr' }, owner.accessToken);
  for (const [i, kg] of [200, 300, 250, 220, 180].entries()) {
    const a = await call('POST', '/api/animals', { name: `Cow ${i + 1}`, species: 'COW', gender: 'FEMALE', purchaseWeightKg: kg, purchasePrice: 1000 }, owner.accessToken);
    assert.equal(a.status, 201);
    animals.push(a.body.animal);
  }
});

test('create item with opening stock in packs; purchase recorded as expense', async () => {
  const res = await call(
    'POST',
    '/api/farm/items',
    { name: 'Albendazole drench', category: 'DEWORMER', unit: 'ml', packLabel: 'bottle', packSize: 1000, lowStockThreshold: 500, initial: { packs: 1, totalCost: 20 } },
    owner.accessToken,
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  bottle = res.body.item;
  assert.equal(bottle.quantity, 1000);
  near(bottle.avgUnitCost, 0.02, 'avg cost');
  assert.equal(bottle.packs, 1);
  const exp = await call('GET', '/api/farm/expenses', null, owner.accessToken);
  assert.equal(exp.body.currency, 'PKR');
  assert.equal(exp.body.items.length, 1);
  assert.equal(exp.body.items[0].category, 'MEDICINE');
  assert.equal(exp.body.items[0].amount, 20);
});

test('use 50 ml on each of 5 animals: stock, cost split, timeline, health records', async () => {
  const res = await call(
    'POST',
    `/api/farm/items/${bottle.id}/use`,
    { animalIds: animals.map((a) => a.id), quantityPerAnimal: 50, note: 'Spring deworming', logHealth: { type: 'DEWORMING', nextDueDate: new Date(Date.now() + 90 * 86400000).toISOString() } },
    owner.accessToken,
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.used, 250);
  near(res.body.cost, 5, 'batch cost');
  assert.equal(res.body.item.quantity, 750);
  assert.ok(res.body.batchId);

  const health = await call('GET', `/api/animals/${animals[0].id}/health`, null, owner.accessToken);
  const rec = health.body.items.find((h) => h.type === 'DEWORMING');
  assert.ok(rec, 'health record created');
  assert.match(rec.treatment, /50 ml Albendazole/);
  const reminders = await call('GET', `/api/reminders?animalId=${animals[0].id}`, null, owner.accessToken);
  assert.ok(reminders.body.items.some((r) => r.type === 'DEWORMING'), 'follow-up reminder');

  const detail = await call('GET', `/api/farm/items/${bottle.id}`, null, owner.accessToken);
  const row = detail.body.movements.find((m) => m.batchId === res.body.batchId);
  assert.equal(row.animals.length, 5, 'batch collapsed into one row');
  assert.equal(row.quantity, -250);

  // Low-stock alert fired (750 <= 500? no) -> not yet.
  const costs = await call('GET', `/api/farm/animals/${animals[0].id}/costs`, null, owner.accessToken);
  near(costs.body.totals.items, 1, 'animal item cost');
  assert.equal(costs.body.totals.purchase, 1000);
  assert.equal(costs.body.itemsUsed[0].quantity, 50);
});

test('dose by body weight, not enough stock, purchase averaging, waste, count', async () => {
  const byKg = await call('POST', `/api/farm/items/${bottle.id}/use`, { animalIds: [animals[0].id, animals[1].id], perKg: 0.1 }, owner.accessToken);
  assert.equal(byKg.status, 201);
  assert.equal(byKg.body.used, 50); // 200 kg * 0.1 + 300 kg * 0.1
  assert.equal(byKg.body.item.quantity, 700);

  const tooMuch = await call('POST', `/api/farm/items/${bottle.id}/use`, { quantity: 5000 }, owner.accessToken);
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.body.error.details.reason, 'INSUFFICIENT_STOCK');

  const buy = await call('POST', `/api/farm/items/${bottle.id}/purchase`, { packs: 1, totalCost: 30, supplier: 'Vet store' }, owner.accessToken);
  assert.equal(buy.status, 201);
  assert.equal(buy.body.item.quantity, 1700);
  near(buy.body.item.avgUnitCost, (700 * 0.02 + 30) / 1700, 'weighted average');

  const waste = await call('POST', `/api/farm/items/${bottle.id}/adjust`, { wasteQuantity: 100, reason: 'SPILLED' }, owner.accessToken);
  assert.equal(waste.body.item.quantity, 1600);
  const count = await call('POST', `/api/farm/items/${bottle.id}/adjust`, { newQuantity: 1580, reason: 'COUNT' }, owner.accessToken);
  assert.equal(count.body.item.quantity, 1580);
});

test('undo a multi-animal use restores stock and removes its health records', async () => {
  const use = await call('POST', `/api/farm/items/${bottle.id}/use`, { animalIds: animals.slice(0, 3).map((a) => a.id), quantityPerAnimal: 40, logHealth: { type: 'DEWORMING' } }, owner.accessToken);
  assert.equal(use.body.item.quantity, 1460);
  const before = (await call('GET', `/api/animals/${animals[2].id}/health`, null, owner.accessToken)).body.items.length;
  const undo = await call('DELETE', `/api/farm/movements/${use.body.movementIds[0]}`, null, owner.accessToken);
  assert.equal(undo.status, 200);
  assert.equal(undo.body.undone, 3);
  assert.equal(undo.body.item.quantity, 1580);
  const after = (await call('GET', `/api/animals/${animals[2].id}/health`, null, owner.accessToken)).body.items.length;
  assert.equal(after, before - 1);
});

test('low-stock alert once when crossing the threshold', async () => {
  await call('PATCH', `/api/farm/items/${bottle.id}`, { lowStockThreshold: 1575 }, owner.accessToken);
  await call('POST', `/api/farm/items/${bottle.id}/use`, { quantity: 10, note: 'calf' }, owner.accessToken);
  await call('POST', `/api/farm/items/${bottle.id}/use`, { quantity: 10, note: 'calf' }, owner.accessToken);
  const n = await call('GET', '/api/notifications', null, owner.accessToken);
  const alerts = n.body.items.filter((x) => x.type === 'STOCK_ALERT');
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].title, /Running low: Albendazole/);
  const low = await call('GET', '/api/farm/items?status=LOW', null, owner.accessToken);
  assert.equal(low.body.items.length, 1);
});

test('expenses, animal assignment, summary', async () => {
  const bad = await call('POST', '/api/farm/expenses', { category: 'VET', amount: -5, description: 'x' }, owner.accessToken);
  assert.equal(bad.status, 400);
  const vet = await call('POST', '/api/farm/expenses', { category: 'VET', amount: 15, description: 'Vet visit', animalId: animals[1].id }, owner.accessToken);
  assert.equal(vet.status, 201);
  const fuel = await call('POST', '/api/farm/expenses', { category: 'FUEL', amount: 40, description: 'Diesel 36 L' }, owner.accessToken);
  assert.equal(fuel.status, 201);
  const edit = await call('PATCH', `/api/farm/expenses/${fuel.body.expense.id}`, { amount: 45 }, owner.accessToken);
  assert.equal(edit.body.expense.amount, 45);

  const s = await call('GET', '/api/farm/summary?period=month', null, owner.accessToken);
  assert.equal(s.status, 200);
  near(s.body.totals.spent, 20 + 30 + 15 + 45, 'month spend');
  assert.equal(s.body.monthly.length, 12);
  assert.ok(s.body.byCategory.some((c) => c.category === 'FUEL' && c.amount === 45));
  assert.ok(s.body.topItemsUsed[0].name.startsWith('Albendazole'));
  assert.ok(s.body.animalCosts.find((a) => a.id === animals[1].id).expenses === 15);
  assert.ok(s.body.totals.stockValue > 0);
  assert.equal(s.body.stock.low.length, 1);

  const del = await call('DELETE', `/api/farm/expenses/${fuel.body.expense.id}`, null, owner.accessToken);
  assert.equal(del.status, 204);
});

test('medicine course takes each given dose from stock, and undo puts it back', async () => {
  const vial = await call('POST', '/api/farm/items', { name: 'Oxytetracycline LA', category: 'MEDICINE', unit: 'ml', packLabel: 'vial', packSize: 100, initial: { quantity: 100, totalCost: 10 } }, owner.accessToken);
  const a = animals[3];
  const noAmount = await call('POST', `/api/animals/${a.id}/medications`, { name: 'Oxytet', dosage: '22 ml', route: 'INJECTION_IM', intervalHours: 72, totalDoses: 3, inventoryItemId: vial.body.item.id }, owner.accessToken);
  assert.equal(noAmount.status, 400);
  const med = await call(
    'POST',
    `/api/animals/${a.id}/medications`,
    { name: 'Oxytet', dosage: '22 ml', route: 'INJECTION_IM', intervalHours: 72, totalDoses: 3, inventoryItemId: vial.body.item.id, doseAmount: 22, startAt: new Date().toISOString() },
    owner.accessToken,
  );
  assert.equal(med.status, 201, JSON.stringify(med.body));
  const medId = med.body.medication.id;
  const detail = await call('GET', `/api/animals/${a.id}/medications/${medId}`, null, owner.accessToken);
  assert.equal(detail.body.stock.neededForCourse, 66);
  assert.equal(detail.body.stock.enough, true);
  const dose = detail.body.doses[0];
  const given = await call('PATCH', `/api/animals/${a.id}/medications/${medId}/doses/${dose.id}`, { status: 'TAKEN' }, owner.accessToken);
  assert.equal(given.body.stock.quantity, 78);
  const again = await call('PATCH', `/api/animals/${a.id}/medications/${medId}/doses/${dose.id}`, { status: 'TAKEN' }, owner.accessToken);
  assert.equal(again.body.stock, undefined, 'no double deduction');
  const undo = await call('PATCH', `/api/animals/${a.id}/medications/${medId}/doses/${dose.id}`, { status: 'PENDING' }, owner.accessToken);
  assert.equal(undo.body.stock.quantity, 100);
});

test('permissions: viewer reads, cannot use; outsider sees nothing', async () => {
  const viewerReg = await call('POST', '/api/auth/register', { name: 'Cost Viewer', email: `costv.${run}@example.test`, password: 'Meadow42River' });
  const inv = await call('POST', '/api/team/invitations', { email: `costv.${run}@example.test`, role: 'VIEWER' }, owner.accessToken);
  await call('POST', '/api/team/invitations/accept', { code: inv.body.code }, viewerReg.body.accessToken);
  const v = viewerReg.body.accessToken;
  const ownerId = owner.user.id;
  const list = await call('GET', `/api/farm/items?ownerId=${ownerId}`, null, v);
  assert.equal(list.status, 200);
  assert.ok(list.body.items.length >= 2);
  const use = await call('POST', `/api/farm/items/${bottle.id}/use`, { quantity: 1 }, v);
  assert.equal(use.status, 403);
  const exp = await call('POST', '/api/farm/expenses', { ownerId, category: 'OTHER', amount: 1, description: 'x' }, v);
  assert.equal(exp.status, 403);

  const outsider = await call('POST', '/api/auth/register', { name: 'Cost Outsider', email: `costo.${run}@example.test`, password: 'Meadow42River' });
  const denied = await call('GET', `/api/farm/items/${bottle.id}`, null, outsider.body.accessToken);
  assert.equal(denied.status, 404);
  const deniedSummary = await call('GET', `/api/farm/summary?ownerId=${ownerId}`, null, outsider.body.accessToken);
  assert.equal(deniedSummary.status, 404);
});
