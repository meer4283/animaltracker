// @ts-nocheck - HTTP-level tests; payload shapes are asserted at runtime.
/**
 * End-to-end: register validation, email verification, forgot-password OTP,
 * team invitations + role permissions, email alerts and admin user management.
 *
 * Needs the API + worker running and Mailpit (docker compose up -d mailpit):
 *   API_URL=http://localhost:4000 MAILPIT_URL=http://localhost:8026 npm test
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const API = process.env.API_URL || 'http://localhost:4000';
const MAILPIT = process.env.MAILPIT_URL || 'http://localhost:8026';
const run = Date.now().toString(36);
const mail = (who) => `${who}.${run}@example.test`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Wait for an email to `to` whose subject matches, return its text. */
async function waitForMail(to, subjectRe, { timeout = 45000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=50`);
    const { messages = [] } = await res.json();
    const hit = messages.find((m) => subjectRe.test(m.Subject));
    if (hit) {
      const full = await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json();
      return { subject: hit.Subject, text: full.Text, html: full.HTML, id: hit.ID };
    }
    await sleep(400);
  }
  throw new Error(`No email to ${to} matching ${subjectRe} within ${timeout}ms`);
}
const codeFrom = (m) => m.subject.match(/\b(\d{6})\b/)[1];
const clearMail = (to) => fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`, { method: 'DELETE' });

const strong = 'Pasture9Green';
const users = {};

async function register(key, extra = {}) {
  const res = await call('POST', '/api/auth/register', { name: `Test ${key}`, email: mail(key), password: strong, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  users[key] = { ...res.body, email: mail(key) };
  return res.body;
}
async function verify(key) {
  const m = await waitForMail(users[key].email, /verification code/);
  const res = await call('POST', '/api/auth/verify-email', { code: codeFrom(m) }, users[key].accessToken);
  assert.equal(res.status, 200);
  assert.equal(res.body.user.emailVerified, true);
}

before(async () => {
  const ok = await fetch(`${MAILPIT}/api/v1/info`).then((r) => r.ok).catch(() => false);
  if (!ok) throw new Error(`Mailpit not reachable at ${MAILPIT} - run: docker compose up -d mailpit`);
});

test('register: field validation messages', async () => {
  const res = await call('POST', '/api/auth/register', {
    name: 'J0hn!!',
    email: 'not-an-email',
    password: 'alllowercase',
    phone: 'abc',
  });
  assert.equal(res.status, 400);
  const f = res.body.error.details.fieldErrors;
  assert.ok(f.name, 'name error');
  assert.ok(f.email, 'email error');
  assert.ok(f.password.some((m) => /uppercase/.test(m)), 'password uppercase rule');
  assert.ok(f.phone, 'phone error');

  const containsEmail = await call('POST', '/api/auth/register', { name: 'Sara Khan', email: mail('sarakhan'), password: `Sarakhan.${run}1A` });
  assert.equal(containsEmail.status, 400);
  assert.match(containsEmail.body.error.details.fieldErrors.password[0], /email name/);

  const common = await call('POST', '/api/auth/register', { name: 'Sara Khan', email: mail('sara2'), password: 'Password123' });
  assert.equal(common.status, 400);
});

test('register sends verification code; verify-email with wrong and right code', async () => {
  const body = await register('owner', { farmName: `Farm ${run}` });
  assert.equal(body.user.emailVerified, false);
  const m = await waitForMail(users.owner.email, /verification code/);
  const code = codeFrom(m);
  const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
  const bad = await call('POST', '/api/auth/verify-email', { code: wrong }, users.owner.accessToken);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.details.attemptsLeft, 4);
  const good = await call('POST', '/api/auth/verify-email', { code }, users.owner.accessToken);
  assert.equal(good.status, 200);
  assert.equal(good.body.user.emailVerified, true);
  await waitForMail(users.owner.email, /Welcome/);
});

test('forgot password: OTP -> reset token -> new password; no account enumeration', async () => {
  const unknown = await call('POST', '/api/auth/forgot-password', { email: mail('nobody') });
  const known = await call('POST', '/api/auth/forgot-password', { email: users.owner.email });
  assert.equal(unknown.status, 200);
  assert.equal(known.status, 200);
  assert.equal(unknown.body.message, known.body.message);

  // Cooldown: an immediate second request sends nothing new (still 200).
  await call('POST', '/api/auth/forgot-password', { email: users.owner.email });

  const m = await waitForMail(users.owner.email, /password reset code/);
  const code = codeFrom(m);
  const wrong = await call('POST', '/api/auth/verify-reset-code', { email: users.owner.email, code: code === '000000' ? '111111' : '000000' });
  assert.equal(wrong.status, 400);

  const ok = await call('POST', '/api/auth/verify-reset-code', { email: users.owner.email, code });
  assert.equal(ok.status, 200);
  const { resetToken } = ok.body;
  // Code is single use.
  const again = await call('POST', '/api/auth/verify-reset-code', { email: users.owner.email, code });
  assert.equal(again.status, 400);

  const weak = await call('POST', '/api/auth/reset-password', { resetToken, password: 'weak' });
  assert.equal(weak.status, 400);
  const same = await call('POST', '/api/auth/reset-password', { resetToken, password: strong });
  assert.equal(same.status, 400);

  const newPass = 'Meadow42River';
  const reset = await call('POST', '/api/auth/reset-password', { resetToken, password: newPass });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.accessToken);
  // Reset token can't be replayed, and old sessions are revoked.
  const replay = await call('POST', '/api/auth/reset-password', { resetToken, password: 'Another42Field' });
  assert.equal(replay.status, 400);
  const oldRefresh = await call('POST', '/api/auth/refresh', { refreshToken: users.owner.refreshToken });
  assert.equal(oldRefresh.status, 401);

  const login = await call('POST', '/api/auth/login', { email: users.owner.email, password: newPass });
  assert.equal(login.status, 200);
  users.owner.accessToken = login.body.accessToken;
});

test('team: invite, accept with code, roles control what members can do', async () => {
  const owner = users.owner.accessToken;
  const animal = await call('POST', '/api/animals', { name: `Shared-${run}`, species: 'GOAT', gender: 'FEMALE', acquisitionType: 'BORN_ON_FARM' }, owner);
  assert.equal(animal.status, 201);
  const animalId = animal.body.animal.id;

  const self = await call('POST', '/api/team/invitations', { email: users.owner.email, role: 'EDITOR' }, owner);
  assert.equal(self.status, 400);

  const inv = await call('POST', '/api/team/invitations', { email: mail('member'), role: 'VIEWER', message: 'Help me with the goats' }, owner);
  assert.equal(inv.status, 201);
  assert.match(inv.body.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const invMail = await waitForMail(mail('member'), /invited you/);
  assert.ok(invMail.text.includes(inv.body.code));
  assert.ok(invMail.text.includes('Help me with the goats'));

  // Someone with a different email can't use the code.
  await register('intruder');
  const stolen = await call('POST', '/api/team/invitations/accept', { code: inv.body.code }, users.intruder.accessToken);
  assert.equal(stolen.status, 403);

  const reg = await register('member');
  assert.equal(reg.pendingInvitations, 1);
  const member = () => users.member.accessToken;

  // Unverified: incoming list is hidden until the email is proven.
  const hidden = await call('GET', '/api/team/invitations/incoming', null, member());
  assert.equal(hidden.body.requiresVerification, true);

  const before = await call('GET', `/api/animals/${animalId}`, null, member());
  assert.equal(before.status, 404);

  const accepted = await call('POST', '/api/team/invitations/accept', { code: inv.body.code.toLowerCase().replace('-', '') }, member());
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.role, 'VIEWER');
  const me = await call('GET', '/api/auth/me', null, member());
  assert.equal(me.body.user.emailVerified, true, 'accepting by code verifies the email');
  const reuse = await call('POST', '/api/team/invitations/accept', { code: inv.body.code }, member());
  assert.equal(reuse.status, 400);

  // VIEWER: can see, can't change.
  const list = await call('GET', '/api/animals?status=ALL', null, member());
  const shared = list.body.items.find((a) => a.id === animalId);
  assert.ok(shared, 'shared animal visible');
  assert.equal(shared.shared, true);
  assert.deepEqual(shared.access.permissions, ['view']);
  const detail = await call('GET', `/api/animals/${animalId}`, null, member());
  assert.equal(detail.body.animal.access.role, 'VIEWER');
  const viewerWrite = await call('POST', `/api/animals/${animalId}/weights`, { weightKg: 30 }, member());
  assert.equal(viewerWrite.status, 403);
  const dash = await call('GET', '/api/dashboard', null, member());
  assert.ok(dash.body.totals.active >= 1, 'shared herd counts on dashboard');

  // Owner view of the team.
  const team = await call('GET', '/api/team', null, owner);
  const row = team.body.members.find((m) => m.user.email === mail('member'));
  assert.ok(row);
  assert.equal(team.body.invitations.length, 0);

  // Only the owner manages the team.
  const memberPromotes = await call('PATCH', `/api/team/members/${row.id}`, { role: 'MANAGER' }, member());
  assert.equal(memberPromotes.status, 404);

  // EDITOR: can add records, can't delete the animal.
  assert.equal((await call('PATCH', `/api/team/members/${row.id}`, { role: 'EDITOR' }, owner)).status, 200);
  const w = await call('POST', `/api/animals/${animalId}/weights`, { weightKg: 31.5 }, member());
  assert.equal(w.status, 201);
  const editorDelete = await call('DELETE', `/api/animals/${animalId}`, null, member());
  assert.equal(editorDelete.status, 403);
  const editorCreate = await call('POST', '/api/animals', { name: 'Nope', species: 'GOAT', ownerId: users.owner.user.id }, member());
  assert.equal(editorCreate.status, 403);

  // MANAGER: can add animals to the owner's herd.
  assert.equal((await call('PATCH', `/api/team/members/${row.id}`, { role: 'MANAGER' }, owner)).status, 200);
  const managerCreate = await call('POST', '/api/animals', { name: `Kid-${run}`, species: 'GOAT', ownerId: users.owner.user.id }, member());
  assert.equal(managerCreate.status, 201);
  assert.equal(managerCreate.body.animal.ownerId, users.owner.user.id);

  // Outsiders still see nothing.
  const outsider = await call('GET', `/api/animals/${animalId}`, null, users.intruder.accessToken);
  assert.equal(outsider.status, 404);

  users.member.membershipId = (await call('GET', '/api/team', null, member())).body.farms[0].id;
  users.owner.memberRowId = row.id;
  users.owner.animalId = animalId;
});

test('email alerts go to the owner and team, respect preferences', async () => {
  await clearMail(users.owner.email);
  await clearMail(users.member.email);
  // Member opts out of health alerts only.
  const pref = await call('PATCH', '/api/auth/me', { emailAlertTypes: ['DOSE_DUE', 'DOSE_MISSED'] }, users.member.accessToken);
  assert.deepEqual(pref.body.user.emailAlertTypes, ['DOSE_DUE', 'DOSE_MISSED']);

  const hr = await call(
    'POST',
    `/api/animals/${users.owner.animalId}/health`,
    { type: 'ILLNESS', title: 'High fever', severity: 'HIGH', temperatureC: 41.2 },
    users.member.accessToken,
  );
  assert.equal(hr.status, 201, JSON.stringify(hr.body));
  const alert = await waitForMail(users.owner.email, /Health alert/);
  assert.match(alert.subject, /serious health issue/);
  assert.ok(alert.html.includes('Health alert'));

  // Member's in-app notification exists, but no email (opted out).
  await sleep(2500);
  const notes = await call('GET', '/api/notifications', null, users.member.accessToken);
  assert.ok(notes.body.items.some((n) => n.type === 'HEALTH_ALERT'));
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${users.member.email}"`)}`);
  const { messages } = await res.json();
  assert.equal(messages.filter((m) => /Health alert/.test(m.Subject)).length, 0);

  // Owner turns everything off -> test email still allowed, alerts not.
  const off = await call('PATCH', '/api/auth/me', { emailAlerts: false }, users.owner.accessToken);
  assert.equal(off.body.user.emailAlerts, false);
  const t = await call('POST', '/api/auth/me/test-email', null, users.owner.accessToken);
  assert.equal(t.status, 200);
  await waitForMail(users.owner.email, /Email alerts are working/);
});

test('member leaves; owner revokes invitations', async () => {
  const leave = await call('DELETE', `/api/team/farms/${users.member.membershipId}`, null, users.member.accessToken);
  assert.equal(leave.status, 204);
  const gone = await call('GET', `/api/animals/${users.owner.animalId}`, null, users.member.accessToken);
  assert.equal(gone.status, 404);

  const inv = await call('POST', '/api/team/invitations', { email: mail('later'), role: 'EDITOR' }, users.owner.accessToken);
  const again = await call('POST', '/api/team/invitations', { email: mail('later'), role: 'MANAGER' }, users.owner.accessToken);
  assert.equal(again.status, 200, 're-invite refreshes the pending invitation');
  assert.equal(again.body.invitation.id, inv.body.invitation.id);
  assert.equal(again.body.invitation.role, 'MANAGER');
  const revoke = await call('DELETE', `/api/team/invitations/${inv.body.invitation.id}`, null, users.owner.accessToken);
  assert.equal(revoke.status, 204);
  await register('later');
  const dead = await call('POST', '/api/team/invitations/accept', { code: again.body.code }, users.later.accessToken);
  assert.equal(dead.status, 400);
});

test('admin: list, search, deactivate users', async () => {
  const notAdmin = await call('GET', '/api/admin/users', null, users.owner.accessToken);
  assert.equal(notAdmin.status, 403);

  const login = await call('POST', '/api/auth/login', { email: 'admin@animaltracker.app', password: 'Admin1234' });
  assert.equal(login.status, 200, 'seeded admin (npm run db:seed)');
  const admin = login.body.accessToken;
  const stats = await call('GET', '/api/admin/stats', null, admin);
  assert.ok(stats.body.users >= 4);
  const found = await call('GET', `/api/admin/users?q=${encodeURIComponent(mail('intruder'))}`, null, admin);
  assert.equal(found.body.items.length, 1);
  const target = found.body.items[0];

  const self = await call('PATCH', `/api/admin/users/${login.body.user.id}`, { isActive: false }, admin);
  assert.equal(self.status, 400);

  const off = await call('PATCH', `/api/admin/users/${target.id}`, { isActive: false }, admin);
  assert.equal(off.status, 200);
  assert.equal(off.body.user.isActive, false);
  const blocked = await call('POST', '/api/auth/login', { email: mail('intruder'), password: strong });
  assert.equal(blocked.status, 401);
  const refresh = await call('POST', '/api/auth/refresh', { refreshToken: users.intruder.refreshToken });
  assert.equal(refresh.status, 401);
});
