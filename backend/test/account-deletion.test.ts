// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * Deleting your own account: password check, what the summary shows, owner
 * vs team member, files removed from disk, other farms' records kept, team
 * told, the last admin can't delete themselves, and the web page for Play.
 * Needs the API running.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { prisma } from '../src/lib/prisma';
import { UPLOAD_ROOT } from '../src/middleware/upload';
import { close as closeRabbit } from '../src/lib/rabbitmq';

const API = process.env.API_URL || 'http://localhost:4000';
const run = Date.now().toString(36);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PASSWORD = 'Meadow42River';

async function call(method, p, body, token, form) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${p}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const photoForm = () => {
  const f = new FormData();
  f.append('photo', new Blob([PNG], { type: 'image/png' }), 'x.png');
  return f;
};
const register = async (key) => {
  const r = await call('POST', '/api/auth/register', { name: `Del ${key}`, email: `del.${key}.${run}@example.test`, password: PASSWORD, farmName: `${key} farm` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const fileOf = (url) => path.join(UPLOAD_ROOT, url.slice(url.indexOf('/uploads/') + '/uploads/'.length));

let owner;
let member;
let ownerGoat;
let memberGoat;
let photoByMember;
let ownerPhoto;
before(async () => {
  owner = await register('owner');
  member = await register('member');
  ownerGoat = (await call('POST', '/api/animals', { name: 'Rani', species: 'GOAT', gender: 'FEMALE' }, owner.accessToken)).body.animal;
  memberGoat = (await call('POST', '/api/animals', { name: 'Moti', species: 'GOAT', gender: 'MALE' }, member.accessToken)).body.animal;
  await prisma.teamMember.create({ data: { ownerId: owner.user.id, memberId: member.user.id, role: 'EDITOR' } });
  ownerPhoto = (await call('POST', `/api/animals/${ownerGoat.id}/photos`, null, owner.accessToken, photoForm())).body.photo;
  photoByMember = (await call('POST', `/api/animals/${ownerGoat.id}/photos`, null, member.accessToken, photoForm())).body.photo;
  assert.ok(ownerPhoto && photoByMember, 'photos uploaded');
  await call('POST', `/api/animals/${ownerGoat.id}/weights`, { weightKg: 31.5 }, member.accessToken);
});
after(async () => {
  await closeRabbit();
  await prisma.$disconnect();
});

test('the summary shows what goes and who is affected', async () => {
  const o = await call('GET', '/api/auth/me/deletion', null, owner.accessToken);
  assert.equal(o.status, 200);
  assert.equal(o.body.farm.animals, 1);
  assert.equal(o.body.hasFarmData, true);
  assert.deepEqual(o.body.teamMembers, ['Del member']);
  assert.equal(o.body.blocked, null);
  const m = await call('GET', '/api/auth/me/deletion', null, member.accessToken);
  assert.deepEqual(m.body.memberOf, ['owner farm']);
});

test('needs the right password and an explicit confirm', async () => {
  assert.equal((await call('DELETE', '/api/auth/me', { password: 'wrong-password', confirm: 'DELETE' }, member.accessToken)).status, 400);
  assert.equal((await call('DELETE', '/api/auth/me', { password: PASSWORD }, member.accessToken)).status, 400);
  assert.equal((await call('DELETE', '/api/auth/me', { password: PASSWORD, confirm: 'DELETE' })).status, 401);
  assert.ok(await prisma.user.findUnique({ where: { id: member.user.id } }), 'still there');
});

test('a team member leaves: their own data goes, the farm they helped keeps its records', async () => {
  const r = await call('DELETE', '/api/auth/me', { password: PASSWORD, confirm: 'DELETE' }, member.accessToken);
  assert.equal(r.status, 204, JSON.stringify(r.body));
  assert.equal(await prisma.user.findUnique({ where: { id: member.user.id } }), null);
  assert.equal(await prisma.animal.findUnique({ where: { id: memberGoat.id } }), null, "the member's own animal is gone");
  // The photo they added to the owner's goat stays, now owned by the farm owner.
  const kept = await prisma.photo.findUnique({ where: { id: photoByMember.id } });
  assert.ok(kept, 'photo on the other farm kept');
  assert.equal(kept.uploadedBy, owner.user.id);
  assert.ok(fs.existsSync(fileOf(photoByMember.url)), 'and its file');
  // Their weigh-in stays, with "recorded by" cleared.
  const w = await prisma.weightRecord.findFirst({ where: { animalId: ownerGoat.id } });
  assert.ok(w);
  assert.equal(w.recordedBy, null);
  // Sessions are gone and the owner was told.
  assert.equal(await prisma.refreshToken.count({ where: { userId: member.user.id } }), 0);
  const n = await prisma.notification.findFirst({ where: { userId: owner.user.id, title: { contains: 'left your team' } } });
  assert.ok(n, 'owner notified');
  assert.equal((await call('POST', '/api/auth/login', { email: member.user.email, password: PASSWORD })).status, 401);
});

test('an owner deletes: the farm, its records and its files go', async () => {
  const helper = await register('helper');
  await prisma.teamMember.create({ data: { ownerId: owner.user.id, memberId: helper.user.id, role: 'VIEWER' } });
  await call('POST', '/api/flocks', { name: 'Shed', startCount: 20 }, owner.accessToken);
  const exp = (await call('POST', '/api/farm/expenses', { category: 'FEED', amount: 50, description: 'Bran' }, owner.accessToken)).body.expense;
  const f = new FormData();
  f.append('receipt', new Blob([PNG], { type: 'image/png' }), 'slip.png');
  const receipt = (await call('POST', `/api/farm/expenses/${exp.id}/receipt`, null, owner.accessToken, f)).body.expense.receiptUrl;
  const animalDir = path.join(UPLOAD_ROOT, 'animals', String(ownerGoat.id));
  assert.ok(fs.existsSync(animalDir) && fs.existsSync(fileOf(receipt)));

  const r = await call('DELETE', '/api/auth/me', { password: PASSWORD, confirm: 'DELETE' }, owner.accessToken);
  assert.equal(r.status, 204, JSON.stringify(r.body));
  const id = owner.user.id;
  assert.equal(await prisma.animal.count({ where: { ownerId: id } }), 0);
  assert.equal(await prisma.flock.count({ where: { ownerId: id } }), 0);
  assert.equal(await prisma.expense.count({ where: { ownerId: id } }), 0);
  assert.equal(await prisma.photo.count({ where: { animalId: ownerGoat.id } }), 0);
  assert.equal(await prisma.teamMember.count({ where: { ownerId: id } }), 0);
  assert.equal(fs.existsSync(animalDir), false, 'animal photos removed from disk');
  assert.equal(fs.existsSync(path.join(UPLOAD_ROOT, 'farm', String(id))), false, 'receipts removed from disk');
  // The helper keeps their account and is told the farm closed.
  assert.ok(await prisma.user.findUnique({ where: { id: helper.user.id } }));
  assert.ok(await prisma.notification.findFirst({ where: { userId: helper.user.id, title: { contains: 'was closed' } } }));
});

test('the only admin cannot delete themselves', async () => {
  const admin = await register('admin');
  await prisma.user.update({ where: { id: admin.user.id }, data: { role: 'ADMIN' } });
  const login = (await call('POST', '/api/auth/login', { email: admin.user.email, password: PASSWORD })).body; // token with the ADMIN role
  const others = await prisma.user.findMany({ where: { role: 'ADMIN', id: { not: admin.user.id } }, select: { id: true } });
  await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { role: 'OWNER' } });
  try {
    const s = await call('GET', '/api/auth/me/deletion', null, login.accessToken);
    assert.match(s.body.blocked, /only admin/);
    const r = await call('DELETE', '/api/auth/me', { password: PASSWORD, confirm: 'DELETE' }, login.accessToken);
    assert.equal(r.status, 409);
  } finally {
    await prisma.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { role: 'ADMIN' } });
  }
  // With another admin around, it works.
  assert.equal((await call('DELETE', '/api/auth/me', { password: PASSWORD, confirm: 'DELETE' }, login.accessToken)).status, others.length ? 204 : 409);
});

test('web page: delete without the app (Google Play requirement)', async () => {
  const user = await register('web');
  const page = await fetch(`${API}/account/delete`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post" action="\/account\/delete"/);
  const post = (body) => fetch(`${API}/account/delete`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  assert.equal((await post({ email: user.user.email, password: 'wrong-password', confirm: 'yes' })).status, 401);
  assert.equal((await post({ email: user.user.email, password: PASSWORD })).status, 400, 'must tick the box');
  assert.equal((await post({ email: 'nobody@example.test', password: PASSWORD, confirm: 'yes' })).status, 401);
  const ok = await post({ email: user.user.email, password: PASSWORD, confirm: 'yes' });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /Account deleted/);
  assert.equal(await prisma.user.findUnique({ where: { id: user.user.id } }), null);
});
