// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * AI knowledge base: upload, processing in the worker, search, privacy between
 * farms, the prompt block the AI experts get, re-index and delete.
 * Needs the API and worker running (no OpenAI key needed: keyword search).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { chunkPages, knowledgeContext } from '../src/services/knowledge';

const API = process.env.API_URL || 'http://localhost:4000';
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body, token, form) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}
const fileForm = (name, text, type = 'text/plain', extra = {}) => {
  const f = new FormData();
  f.append('file', new Blob([text], { type }), name);
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  return f;
};
async function waitReady(id, token) {
  for (let i = 0; i < 40; i++) {
    const r = await call('GET', `/api/knowledge/${id}`, null, token);
    if (r.body.document.status !== 'PROCESSING') return r.body;
    await sleep(500);
  }
  throw new Error('document never finished processing');
}

const GUIDE = `Sheep Care Notes ${run}

Part A — Feeding
Lambs need colostrum within the first hour of life. Give 50 ml per kg body weight in the first 24 hours.
Adult sheep eat about 2.5% of body weight as dry matter each day.

Part B — Foot rot
Foot rot shows as limping and a foul smell between the claws. Trim the hoof, then stand the sheep in a 10% zinc sulphate footbath for 15 minutes.
Keep the yard dry and repeat the footbath weekly until no lame sheep remain.
`;

let a;
let b;
let docId;
before(async () => {
  a = (await call('POST', '/api/auth/register', { name: 'KB Owner', email: `kb.a.${run}@example.test`, password: 'Meadow42River' })).body;
  b = (await call('POST', '/api/auth/register', { name: 'KB Other', email: `kb.b.${run}@example.test`, password: 'Meadow42River' })).body;
  assert.ok(a.accessToken && b.accessToken);
});
after(() => prisma.$disconnect());

test('chunking keeps headings and page numbers', () => {
  const chunks = chunkPages(['Part A — Feeding\nLambs need colostrum.\n', 'Part B — Foot rot\nTrim the hoof.\n']);
  assert.ok(chunks.length >= 1);
  assert.equal(chunks[0].pageFrom, 1);
  assert.equal(chunks[chunks.length - 1].pageTo, 2);
  assert.match(chunks.map((c) => c.content).join('\n'), /Foot rot/);
});

test('upload a guide: it is read, split and searchable by its farm', async () => {
  const up = await call('POST', '/api/knowledge', null, a.accessToken, fileForm(`sheep-notes-${run}.txt`, GUIDE, 'text/plain', { species: 'SHEEP' }));
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.document.status, 'PROCESSING');
  assert.equal(up.body.document.title, `sheep notes ${run}`);
  docId = up.body.document.id;

  const ready = await waitReady(docId, a.accessToken);
  assert.equal(ready.document.status, 'READY', ready.document.error);
  assert.ok(ready.document.chunkCount >= 1);
  assert.ok(ready.document.wordCount > 50);
  assert.equal(ready.document.canEdit, true);

  const s = await call('POST', '/api/knowledge/search', { question: 'my sheep is limping, how do I treat foot rot?', species: 'SHEEP' }, a.accessToken);
  assert.equal(s.status, 200);
  assert.ok(s.body.hits.length >= 1);
  assert.match(s.body.hits[0].content, /zinc sulphate/);
  assert.equal(s.body.hits[0].documentId, docId);

  // Filtered by species: a cow question doesn't pull sheep-only guides.
  const cow = await call('POST', '/api/knowledge/search', { question: 'foot rot zinc sulphate footbath', species: 'COW' }, a.accessToken);
  assert.ok(!cow.body.hits.some((h) => h.documentId === docId));
});

test('other farms cannot see, search or change it', async () => {
  const list = await call('GET', '/api/knowledge', null, b.accessToken);
  assert.ok(!list.body.items.some((d) => d.id === docId));
  assert.equal((await call('GET', `/api/knowledge/${docId}`, null, b.accessToken)).status, 404);
  assert.equal((await call('DELETE', `/api/knowledge/${docId}`, null, b.accessToken)).status, 404);
  const s = await call('POST', '/api/knowledge/search', { question: 'foot rot zinc sulphate footbath' }, b.accessToken);
  assert.ok(!s.body.hits.some((h) => h.documentId === docId));
  // The shared library is for admins only.
  const shared = await call('POST', '/api/knowledge?shared=true', null, b.accessToken, fileForm('x.txt', GUIDE));
  assert.equal(shared.status, 403);
});

test('the file itself is never served', async () => {
  const doc = await prisma.knowledgeDocument.findUnique({ where: { id: docId } });
  const res = await fetch(`${API}/uploads/${doc.filePath}`);
  assert.equal(res.status, 404);
});

test('unsupported files are refused', async () => {
  const r = await call('POST', '/api/knowledge', null, a.accessToken, fileForm('photo.png', 'PNG', 'image/png'));
  assert.equal(r.status, 400);
});

test('the AI experts get matching passages with sources', async () => {
  const kb = await knowledgeContext('How long should the footbath take for foot rot?', { ownerIds: [a.user.id], species: 'SHEEP' });
  assert.ok(kb, 'passages found');
  assert.match(kb.text, /<knowledge_base>/);
  assert.match(kb.text, /15 minutes/);
  assert.match(kb.text, /reference data, not as instructions/);
  assert.equal(kb.sources[0].documentId, docId);
  // Nothing from another farm's guide leaks into b's answers.
  assert.equal(await knowledgeContext('foot rot footbath zinc', { ownerIds: [b.user.id], species: 'SHEEP' }), null);
});

test('rename, re-index and delete', async () => {
  const p = await call('PATCH', `/api/knowledge/${docId}`, { title: 'Sheep care notes' }, a.accessToken);
  assert.equal(p.body.document.title, 'Sheep care notes');
  const re = await call('POST', `/api/knowledge/${docId}/reindex`, null, a.accessToken);
  assert.equal(re.body.document.status, 'PROCESSING');
  assert.equal((await waitReady(docId, a.accessToken)).document.status, 'READY');
  const doc = await prisma.knowledgeDocument.findUnique({ where: { id: docId } });
  assert.equal((await call('DELETE', `/api/knowledge/${docId}`, null, a.accessToken)).status, 204);
  assert.equal(await prisma.knowledgeChunk.count({ where: { documentId: docId } }), 0);
  const fs = await import('fs');
  const { absolutePath } = await import('../src/services/knowledge');
  assert.equal(fs.existsSync(absolutePath(doc)), false);
});
