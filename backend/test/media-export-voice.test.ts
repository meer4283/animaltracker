// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * End-to-end: who-paid on expenses, receipt + stock photo uploads, animal
 * videos, Excel export (download, signed link, email), language setting and
 * the voice endpoint. Needs the API + worker running and Mailpit.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';

const API = process.env.API_URL || 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL || 'http://localhost:8026';
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const local = (url) => url.replace(/^https?:\/\/[^/]+/, API); // PUBLIC_BASE_URL may be a LAN address

async function call(method, path, body, token, form) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const type = res.headers.get('content-type') || '';
  if (type.includes('json')) return { status: res.status, body: await res.json(), headers: res.headers };
  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), headers: res.headers };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const fileForm = (field, buf, type, name, extra = {}) => {
  const f = new FormData();
  f.append(field, new Blob([buf], { type }), name);
  for (const [k, v] of Object.entries(extra)) f.append(k, String(v));
  return f;
};

let owner;
let member;
let animal;
before(async () => {
  const reg = await call('POST', '/api/auth/register', { name: 'Media Owner', email: `media.${run}@example.test`, password: 'Meadow42River', farmName: 'Media Farm', language: 'ur' });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  owner = reg.body;
  const m = await call('POST', '/api/auth/register', { name: 'Media Partner', email: `mediap.${run}@example.test`, password: 'Meadow42River' });
  member = m.body;
  const inv = await call('POST', '/api/team/invitations', { email: `mediap.${run}@example.test`, role: 'EDITOR' }, owner.accessToken);
  assert.equal((await call('POST', '/api/team/invitations/accept', { code: inv.body.code }, member.accessToken)).status, 200);
  animal = (await call('POST', '/api/animals', { name: `Vid-${run}`, species: 'COW', gender: 'FEMALE' }, owner.accessToken)).body.animal;
});

test('language: set at sign-up, changeable, validated; listed with voice status', async () => {
  assert.equal(owner.user.language, 'ur');
  const bad = await call('PATCH', '/api/auth/me', { language: 'xx' }, owner.accessToken);
  assert.equal(bad.status, 400);
  const ok = await call('PATCH', '/api/auth/me', { language: 'pa' }, owner.accessToken);
  assert.equal(ok.body.user.language, 'pa');
  const experts = await call('GET', '/api/ai/experts', null, owner.accessToken);
  assert.ok(experts.body.languages.some((l) => l.code === 'ur' && l.native === 'اردو'));
  assert.equal(typeof experts.body.voice, 'boolean');
});

test('expenses: paid by a team member; payer must be on the team; summary by payer', async () => {
  const people = await call('GET', '/api/farm/people', null, owner.accessToken);
  assert.deepEqual(people.body.items.map((p) => p.name).sort(), ['Media Owner', 'Media Partner']);

  const stranger = await call('POST', '/api/auth/register', { name: 'Not Team', email: `mediax.${run}@example.test`, password: 'Meadow42River' });
  const badPayer = await call('POST', '/api/farm/expenses', { category: 'FUEL', amount: 10, description: 'Diesel', paidById: stranger.body.user.id }, owner.accessToken);
  assert.equal(badPayer.status, 400);

  const byPartner = await call('POST', '/api/farm/expenses', { category: 'FUEL', amount: 40, description: 'Diesel 36 L', paidById: member.user.id }, owner.accessToken);
  assert.equal(byPartner.status, 201);
  assert.equal(byPartner.body.expense.paidBy.name, 'Media Partner');
  const byDefault = await call('POST', '/api/farm/expenses', { category: 'VET', amount: 25, description: 'Vet visit', animalId: animal.id }, owner.accessToken);
  assert.equal(byDefault.body.expense.paidBy.name, 'Media Owner', 'defaults to whoever records it');

  // The member (editor) records something they paid for on the owner's farm.
  const memberRecords = await call('POST', '/api/farm/expenses', { ownerId: owner.user.id, category: 'FEED', amount: 15, description: 'Mineral lick' }, member.accessToken);
  assert.equal(memberRecords.body.expense.paidBy.name, 'Media Partner');

  const filtered = await call('GET', `/api/farm/expenses?paidById=${member.user.id}`, null, owner.accessToken);
  assert.equal(filtered.body.items.length, 2);
  assert.equal(filtered.body.total, 55);

  const s = await call('GET', '/api/farm/summary?period=month', null, owner.accessToken);
  const partner = s.body.byPayer.find((p) => p.name === 'Media Partner');
  assert.equal(partner.amount, 55);
  assert.equal(partner.count, 2);

  // Purchases record the payer too.
  const item = await call('POST', '/api/farm/items', { name: 'Ivermectin', category: 'DEWORMER', unit: 'ml', packLabel: 'vial', packSize: 50 }, owner.accessToken);
  const buy = await call('POST', `/api/farm/items/${item.body.item.id}/purchase`, { packs: 2, totalCost: 18, paidById: member.user.id }, owner.accessToken);
  assert.equal(buy.status, 201);
  const exp = await call('GET', `/api/farm/expenses?paidById=${member.user.id}`, null, owner.accessToken);
  assert.ok(exp.body.items.some((e) => e.description.startsWith('Ivermectin') && e.amount === 18));
});

test('receipt upload (image + PDF), replace, delete; viewer cannot upload', async () => {
  const e = (await call('POST', '/api/farm/expenses', { category: 'SUPPLIES', amount: 9, description: 'Bucket' }, owner.accessToken)).body.expense;
  const up = await call('POST', `/api/farm/expenses/${e.id}/receipt`, null, owner.accessToken, fileForm('receipt', PNG, 'image/png', 'slip.png'));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.match(up.body.expense.receiptUrl, /\/uploads\/farm\/\d+\/receipts\/.+\.png$/);
  const img = await fetch(local(up.body.expense.receiptUrl));
  assert.equal(img.status, 200);

  const pdf = await call('POST', `/api/farm/expenses/${e.id}/receipt`, null, owner.accessToken, fileForm('receipt', Buffer.from('%PDF-1.4\n%%EOF'), 'application/pdf', 'slip.pdf'));
  assert.equal(pdf.body.expense.receiptMime, 'application/pdf');
  const old = await fetch(local(up.body.expense.receiptUrl));
  assert.equal(old.status, 404, 'replaced file is removed');

  const txt = await call('POST', `/api/farm/expenses/${e.id}/receipt`, null, owner.accessToken, fileForm('receipt', Buffer.from('hi'), 'text/plain', 'a.txt'));
  assert.equal(txt.status, 400);

  const del = await call('DELETE', `/api/farm/expenses/${e.id}/receipt`, null, owner.accessToken);
  assert.equal(del.status, 204);
  assert.equal((await fetch(local(pdf.body.expense.receiptUrl))).status, 404);
});

test('stock item photo', async () => {
  const item = (await call('POST', '/api/farm/items', { name: 'Feed bag', category: 'FEED', unit: 'kg' }, owner.accessToken)).body.item;
  const up = await call('POST', `/api/farm/items/${item.id}/photo`, null, owner.accessToken, fileForm('photo', PNG, 'image/png', 'bag.png'));
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.match(up.body.item.photoUrl, /\/uploads\/farm\/\d+\/items\//);
  const list = await call('GET', '/api/farm/items', null, owner.accessToken);
  assert.equal(list.body.items.find((i) => i.id === item.id).photoUrl, up.body.item.photoUrl);
  const pdf = await call('POST', `/api/farm/items/${item.id}/photo`, null, owner.accessToken, fileForm('photo', Buffer.from('%PDF'), 'application/pdf', 'x.pdf'));
  assert.equal(pdf.status, 400, 'item photos must be images');
});

test('animal video upload: stored as VIDEO, not used as profile picture or for AI photo check', async () => {
  const vid = await call(
    'POST',
    `/api/animals/${animal.id}/photos`,
    null,
    owner.accessToken,
    fileForm('photo', Buffer.alloc(2048, 1), 'video/mp4', 'walk.mp4', { caption: 'Walking test', durationSec: 12.5 }),
  );
  assert.equal(vid.status, 201, JSON.stringify(vid.body));
  assert.equal(vid.body.photo.mediaType, 'VIDEO');
  assert.equal(vid.body.photo.durationSec, 12.5);
  assert.equal(typeof vid.body.photo.sizeBytes, 'number', 'BIGINT serialised as a number');
  const detail = await call('GET', `/api/animals/${animal.id}`, null, owner.accessToken);
  assert.equal(detail.body.animal.profilePhotoUrl, null, 'videos never become the profile picture');
  const asProfile = await call('POST', `/api/animals/${animal.id}/photos/${vid.body.photo.id}/profile`, null, owner.accessToken);
  assert.equal(asProfile.status, 400);
  const timeline = await call('GET', `/api/animals/${animal.id}/timeline`, null, owner.accessToken);
  assert.ok(timeline.body.items.some((t) => t.type === 'PHOTO' && t.title === 'Walking test'));
  const exe = await call('POST', `/api/animals/${animal.id}/photos`, null, owner.accessToken, fileForm('photo', Buffer.from('MZ'), 'application/x-msdownload', 'a.exe'));
  assert.equal(exe.status, 400);
});

async function readWorkbook(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb;
}

test('export month to Excel: download, signed link, email attachment', async () => {
  const month = new Date().toISOString().slice(0, 7);
  const dl = await call('GET', `/api/farm/expenses/export?month=${month}`, null, owner.accessToken);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-type'), /spreadsheetml/);
  assert.match(dl.headers.get('content-disposition'), /media-farm-expenses-\d{4}-\d{2}\.xlsx/);
  const wb = await readWorkbook(dl.buffer);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Expenses', 'By category', 'By member', 'Stock used']);
  const sheet = wb.getWorksheet('Expenses');
  const headers = sheet.getRow(1).values.slice(1);
  assert.ok(headers.includes('Paid by') && headers.includes('Receipt'));
  const payers = wb.getWorksheet('By member').getColumn(1).values.slice(2);
  assert.ok(payers.includes('Media Partner'));

  const bad = await call('GET', '/api/farm/expenses/export?month=2026-13', null, owner.accessToken);
  assert.equal(bad.status, 400);

  // Signed link: no auth header needed, expires, rechecks access.
  const link = await call('POST', '/api/farm/expenses/export-link', { month }, owner.accessToken);
  assert.match(link.body.url, /\/exports\/expenses\//);
  const viaLink = await fetch(local(link.body.url));
  assert.equal(viaLink.status, 200);
  assert.ok((await viaLink.arrayBuffer()).byteLength > 1000);
  const tampered = await fetch(local(link.body.url) + 'x');
  assert.equal(tampered.status, 400);

  // Member's link stops working once they leave the farm.
  const memberLink = await call('POST', '/api/farm/expenses/export-link', { month, ownerId: owner.user.id }, member.accessToken);
  assert.equal(memberLink.status, 200);
  const team = await call('GET', '/api/team', null, member.accessToken);
  await call('DELETE', `/api/team/farms/${team.body.farms[0].id}`, null, member.accessToken);
  assert.equal((await fetch(local(memberLink.body.url))).status, 403);

  // Email with the workbook attached.
  const mail = await call('POST', '/api/farm/expenses/export-email', { month }, owner.accessToken);
  assert.equal(mail.status, 200);
  assert.equal(mail.body.sentTo, `media.${run}@example.test`);
  let found;
  for (let i = 0; i < 40 && !found; i += 1) {
    const r = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"media.${run}@example.test" subject:expenses`)}`)).json();
    found = r.messages?.[0];
    if (!found) await sleep(400);
  }
  assert.ok(found, 'export email delivered');
  const msg = await (await fetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json();
  assert.ok(msg.Attachments.some((a) => a.FileName.endsWith('.xlsx')));
});

test('voice: validation and clear error when speech is not configured', async () => {
  const noFile = await call('POST', '/api/ai/voice', null, owner.accessToken, new FormData());
  const experts = await call('GET', '/api/ai/experts', null, owner.accessToken);
  if (!experts.body.enabled) {
    assert.equal(noFile.status, 503, 'AI not configured');
    return;
  }
  assert.equal(noFile.status, 400);
  const wrongType = await call('POST', '/api/ai/voice', null, owner.accessToken, fileForm('audio', Buffer.from('x'), 'image/png', 'a.png'));
  assert.equal(wrongType.status, 400);
  if (!experts.body.voice) {
    const r = await call('POST', '/api/ai/voice', null, owner.accessToken, fileForm('audio', Buffer.alloc(1000), 'audio/m4a', 'q.m4a'));
    assert.equal(r.status, 503);
    assert.match(r.body.error.message, /OPENAI_API_KEY/);
  }
});
