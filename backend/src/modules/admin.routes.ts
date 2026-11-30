import type { User } from '@prisma/client';
/**
 * User management for global admins (users.role = ADMIN).
 * List / search accounts, change role, activate or deactivate.
 * Deactivating revokes every refresh token, so the user is signed out within
 * one access-token lifetime (15 min).
 */
import express from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { ah, badRequest, notFound } from '../lib/errors';
import { validate } from '../middleware/validate';
import { requireRole } from '../middleware/auth';
import { id, pagination, pageArgs, pageMeta } from './common';

const router = express.Router();
router.use(requireRole('ADMIN'));

type AdminUserRow = User & { _count?: { animals: number; teamMembers: number; memberships: number } };
const adminView = (u: AdminUserRow) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  farmName: u.farmName,
  isActive: u.isActive,
  emailVerified: Boolean(u.emailVerifiedAt),
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
  counts: u._count ? { animals: u._count.animals, members: u._count.teamMembers, memberships: u._count.memberships } : undefined,
});

router.get(
  '/stats',
  ah(async (_req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 86400 * 1000);
    const [users, active, verified, newThisWeek, animals, teams] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { isActive: true } }),
      prisma.user.count({ where: { emailVerifiedAt: { not: null } } }),
      prisma.user.count({ where: { createdAt: { gte: weekAgo } } }),
      prisma.animal.count(),
      prisma.teamMember.count(),
    ]);
    res.json({ users, active, verified, newThisWeek, animals, teamMemberships: teams });
  }),
);

router.get(
  '/users',
  validate({
    query: pagination.extend({
      q: z.string().trim().max(100).optional(),
      role: z.enum(['OWNER', 'VET', 'ADMIN']).optional(),
      status: z.enum(['ACTIVE', 'INACTIVE', 'ALL']).default('ALL'),
    }),
  }),
  ah(async (req, res) => {
    const { q, role, status } = req.query;
    const where = {
      ...(role && { role }),
      ...(status !== 'ALL' && { isActive: status === 'ACTIVE' }),
      ...(q && { OR: [{ name: { contains: q } }, { email: { contains: q } }, { farmName: { contains: q } }] }),
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(req.query),
        include: { _count: { select: { animals: true, teamMembers: true, memberships: true } } },
      }),
      prisma.user.count({ where }),
    ]);
    res.json({ items: items.map(adminView), meta: pageMeta(req.query, total) });
  }),
);

router.patch(
  '/users/:userId',
  validate({
    params: z.object({ userId: id }),
    body: z
      .object({ role: z.enum(['OWNER', 'VET', 'ADMIN']).optional(), isActive: z.boolean().optional() })
      .refine((b) => Object.keys(b).length > 0, 'Nothing to update'),
  }),
  ah(async (req, res) => {
    const { userId } = req.params;
    if (userId === req.user.id && (req.body.isActive === false || (req.body.role && req.body.role !== 'ADMIN'))) {
      throw badRequest("You can't deactivate or demote your own admin account");
    }
    const exists = await prisma.user.findUnique({ where: { id: userId } });
    if (!exists) throw notFound('User');
    const user = await prisma.$transaction(async (tx) => {
      if (req.body.isActive === false || req.body.role) {
        // Force re-login so the new role / status applies everywhere.
        await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      return tx.user.update({ where: { id: userId }, data: req.body, include: { _count: { select: { animals: true, teamMembers: true, memberships: true } } } });
    });
    res.json({ user: adminView(user) });
  }),
);

export default router;
