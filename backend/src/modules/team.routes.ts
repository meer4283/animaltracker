import type { Invitation, User } from '@prisma/client';
/**
 * Team management: invite people by email to an owner's herd with a role,
 * manage members, accept / decline invitations, leave a shared herd.
 *
 * Invitation codes are 8 characters (e.g. K7Q2-M9XD), sent by email and
 * returned once to the inviter so they can also share it directly. Only a
 * SHA-256 of the code is stored. Accepting requires the signed-in account's
 * email to match the invitation, so a leaked code alone grants nothing.
 */
import crypto from 'crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import env from '../config/env';
import { prisma } from '../lib/prisma';
import { ah, badRequest, conflict, forbidden, notFound, type ValidatedRequest } from '../lib/errors';
import { validate } from '../middleware/validate';
import { TEAM_ROLES, permissionsFor } from '../services/access';
import { queueEmail } from '../services/email';
import { invitationEmail } from '../services/email/templates';
import { notify } from '../services/notify';
import { id } from './common';

const router = express.Router();

const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  keyGenerator: (req) => `invite:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many invitations, try again later' } },
});

// No 0/O/1/I/L to avoid mix-ups when typed.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newInviteCode() {
  const bytes = crypto.randomBytes(8);
  const raw = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
const normalizeCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashInvite = (code: string) => crypto.createHash('sha256').update(normalizeCode(code)).digest('hex');

const userCard = (u: Pick<User, 'id' | 'name' | 'email' | 'farmName'> | null | undefined) => (u ? { id: u.id, name: u.name, email: u.email, farmName: u.farmName } : null);
const invitationView = (i: Invitation & { owner?: User | null; inviter?: User | null }) => ({
  id: i.id,
  email: i.email,
  role: i.role,
  status: i.status === 'PENDING' && i.expiresAt < new Date() ? 'EXPIRED' : i.status,
  message: i.message,
  expiresAt: i.expiresAt,
  createdAt: i.createdAt,
  owner: userCard(i.owner),
  invitedBy: userCard(i.inviter),
});

/** Only the herd owner (or a global admin acting as themselves) manages the team. */
const ownerId = (req: ValidatedRequest) => req.user.id;

async function sendInvite(invitation: Invitation, inviter: Pick<User, 'name'>, code: string) {
  const [owner, existing] = await Promise.all([
    prisma.user.findUnique({ where: { id: invitation.ownerId } }),
    prisma.user.findUnique({ where: { email: invitation.email }, select: { id: true } }),
  ]);
  await queueEmail({
    to: invitation.email,
    ...invitationEmail({
      inviterName: inviter.name,
      farmName: owner?.farmName,
      role: invitation.role,
      code,
      days: env.INVITE_TTL_DAYS,
      message: invitation.message,
      hasAccount: Boolean(existing),
    }),
  });
}

// ---------- Overview ----------
router.get(
  '/',
  ah(async (req, res) => {
    const me = req.user.id;
    const [members, invitations, farms] = await Promise.all([
      prisma.teamMember.findMany({ where: { ownerId: me }, include: { member: true }, orderBy: { createdAt: 'asc' } }),
      prisma.invitation.findMany({
        where: { ownerId: me, status: 'PENDING' },
        include: { owner: true, inviter: true },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.teamMember.findMany({ where: { memberId: me }, include: { owner: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    res.json({
      members: members.map((m) => ({ id: m.id, role: m.role, since: m.createdAt, user: userCard(m.member), permissions: permissionsFor(m.role) })),
      invitations: invitations.map(invitationView),
      farms: farms.map((m) => ({ id: m.id, role: m.role, since: m.createdAt, owner: userCard(m.owner), permissions: permissionsFor(m.role) })),
      roles: TEAM_ROLES.map((r) => ({ role: r, permissions: permissionsFor(r) })),
    });
  }),
);

// ---------- Invite ----------
router.post(
  '/invitations',
  inviteLimiter,
  validate({
    body: z.object({
      email: z.string().trim().toLowerCase().email('Enter a valid email address').max(191),
      role: z.enum(TEAM_ROLES).default('VIEWER'),
      message: z.string().trim().max(500).optional(),
    }),
  }),
  ah(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    const { email, role, message } = req.body;
    if (email === me.email) throw badRequest("You can't invite yourself");

    const invitee = await prisma.user.findUnique({ where: { email } });
    if (invitee) {
      const already = await prisma.teamMember.findUnique({ where: { ownerId_memberId: { ownerId: me.id, memberId: invitee.id } } });
      if (already) throw conflict(`${invitee.name} is already on your team`);
    }

    const code = newInviteCode();
    const data = {
      role,
      message: message || null,
      codeHash: hashInvite(code),
      invitedBy: me.id,
      expiresAt: new Date(Date.now() + env.INVITE_TTL_DAYS * 86400 * 1000),
    };
    // One live invitation per email: re-inviting refreshes it.
    const pending = await prisma.invitation.findFirst({ where: { ownerId: me.id, email, status: 'PENDING' } });
    const invitation = pending
      ? await prisma.invitation.update({ where: { id: pending.id }, data, include: { owner: true, inviter: true } })
      : await prisma.invitation.create({ data: { ...data, ownerId: me.id, email }, include: { owner: true, inviter: true } });

    await sendInvite(invitation, me, code);
    if (invitee) {
      await notify({
        userId: invitee.id,
        type: 'SYSTEM',
        title: `${me.name} invited you to their farm`,
        body: `Join ${me.farmName || `${me.name}'s farm`} as ${role.toLowerCase()} from Profile → Team.`,
        data: { invitationId: invitation.id, kind: 'INVITATION' },
      });
    }
    res.status(pending ? 200 : 201).json({ invitation: invitationView(invitation), code });
  }),
);

router.post(
  '/invitations/:invitationId/resend',
  inviteLimiter,
  validate({ params: z.object({ invitationId: id }) }),
  ah(async (req, res) => {
    const inv = await prisma.invitation.findFirst({ where: { id: req.params.invitationId, ownerId: ownerId(req), status: 'PENDING' } });
    if (!inv) throw notFound('Invitation');
    const code = newInviteCode();
    const invitation = await prisma.invitation.update({
      where: { id: inv.id },
      data: { codeHash: hashInvite(code), expiresAt: new Date(Date.now() + env.INVITE_TTL_DAYS * 86400 * 1000) },
      include: { owner: true, inviter: true },
    });
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    await sendInvite(invitation, me, code);
    res.json({ invitation: invitationView(invitation), code });
  }),
);

router.delete(
  '/invitations/:invitationId',
  validate({ params: z.object({ invitationId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.invitation.updateMany({
      where: { id: req.params.invitationId, ownerId: ownerId(req), status: 'PENDING' },
      data: { status: 'REVOKED' },
    });
    if (!count) throw notFound('Invitation');
    res.status(204).end();
  }),
);

// ---------- Invitations sent to me ----------
router.get(
  '/invitations/incoming',
  ah(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    // Listing by email match is only safe once the email is proven.
    if (!me.emailVerifiedAt) return res.json({ items: [], requiresVerification: true });
    const items = await prisma.invitation.findMany({
      where: { email: me.email, status: 'PENDING', expiresAt: { gt: new Date() } },
      include: { owner: true, inviter: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items: items.map(invitationView), requiresVerification: false });
  }),
);

async function acceptInvitation(inv: Invitation, me: User) {
  if (inv.ownerId === me.id) throw badRequest("You can't join your own farm");
  await prisma.$transaction([
    prisma.teamMember.upsert({
      where: { ownerId_memberId: { ownerId: inv.ownerId, memberId: me.id } },
      create: { ownerId: inv.ownerId, memberId: me.id, role: inv.role, invitedBy: inv.invitedBy },
      update: { role: inv.role },
    }),
    prisma.invitation.update({ where: { id: inv.id }, data: { status: 'ACCEPTED', acceptedBy: me.id, acceptedAt: new Date() } }),
  ]);
  await notify({
    userId: inv.ownerId,
    type: 'SYSTEM',
    title: `${me.name} joined your team`,
    body: `${me.name} (${me.email}) accepted your invitation as ${inv.role.toLowerCase()}.`,
    data: { kind: 'TEAM_JOINED', memberId: me.id },
  });
  const owner = await prisma.user.findUnique({ where: { id: inv.ownerId } });
  return { owner: userCard(owner), role: inv.role, permissions: permissionsFor(inv.role) };
}

const acceptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  keyGenerator: (req) => `accept:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
});

/** Accept with the code from the email. The code proves the mailbox. */
router.post(
  '/invitations/accept',
  acceptLimiter,
  validate({ body: z.object({ code: z.string().trim().min(8).max(12) }) }),
  ah(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    const inv = await prisma.invitation.findUnique({ where: { codeHash: hashInvite(req.body.code) } });
    if (!inv || inv.status !== 'PENDING' || inv.expiresAt < new Date()) throw badRequest('This invite code is invalid or has expired');
    if (inv.email !== me.email) {
      throw forbidden(`This invitation was sent to a different email. Sign in with that email to accept it.`);
    }
    if (!me.emailVerifiedAt) await prisma.user.update({ where: { id: me.id }, data: { emailVerifiedAt: new Date() } });
    res.json(await acceptInvitation(inv, me));
  }),
);

/** Accept from the in-app list (email must be verified). */
router.post(
  '/invitations/:invitationId/accept',
  acceptLimiter,
  validate({ params: z.object({ invitationId: id }) }),
  ah(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!me.emailVerifiedAt) throw forbidden('Verify your email first, or use the invite code from the email');
    const inv = await prisma.invitation.findFirst({
      where: { id: req.params.invitationId, email: me.email, status: 'PENDING', expiresAt: { gt: new Date() } },
    });
    if (!inv) throw notFound('Invitation');
    res.json(await acceptInvitation(inv, me));
  }),
);

router.post(
  '/invitations/:invitationId/decline',
  validate({ params: z.object({ invitationId: id }) }),
  ah(async (req, res) => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    const { count } = await prisma.invitation.updateMany({
      where: { id: req.params.invitationId, email: me.email, status: 'PENDING' },
      data: { status: 'DECLINED' },
    });
    if (!count) throw notFound('Invitation');
    res.status(204).end();
  }),
);

// ---------- Members ----------
router.patch(
  '/members/:memberId',
  validate({ params: z.object({ memberId: id }), body: z.object({ role: z.enum(TEAM_ROLES) }) }),
  ah(async (req, res) => {
    const m = await prisma.teamMember.findFirst({ where: { id: req.params.memberId, ownerId: ownerId(req) } });
    if (!m) throw notFound('Member');
    const updated = await prisma.teamMember.update({ where: { id: m.id }, data: { role: req.body.role }, include: { member: true } });
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    await notify({
      userId: m.memberId,
      type: 'SYSTEM',
      title: 'Your team role changed',
      body: `${me.name} changed your role to ${req.body.role.toLowerCase()}.`,
      data: { kind: 'ROLE_CHANGED', ownerId: me.id },
    });
    res.json({ member: { id: updated.id, role: updated.role, since: updated.createdAt, user: userCard(updated.member), permissions: permissionsFor(updated.role) } });
  }),
);

router.delete(
  '/members/:memberId',
  validate({ params: z.object({ memberId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.teamMember.deleteMany({ where: { id: req.params.memberId, ownerId: ownerId(req) } });
    if (!count) throw notFound('Member');
    res.status(204).end();
  }),
);

/** Leave a farm someone else shared with me. :membershipId is the farms[].id */
router.delete(
  '/farms/:membershipId',
  validate({ params: z.object({ membershipId: id }) }),
  ah(async (req, res) => {
    const { count } = await prisma.teamMember.deleteMany({ where: { id: req.params.membershipId, memberId: req.user.id } });
    if (!count) throw notFound('Membership');
    res.status(204).end();
  }),
);

export default router;
export { newInviteCode, hashInvite };
