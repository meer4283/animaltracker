/**
 * Deleting your own account (App Store / Play Store requirement).
 *
 * Owner: the farm goes with them. Their animals, flocks, records, costs,
 * stock, reminders, AI chats and uploaded guides are deleted by the foreign
 * keys (ON DELETE CASCADE), then their files are removed from disk. Team
 * members lose access and are told.
 *
 * Member of someone else's farm: only their account goes. Records they
 * entered on that farm stay (the "recorded by" link is cleared), and photos
 * they uploaded there are handed to the farm owner instead of being deleted.
 */
import fs from 'fs/promises';
import path from 'path';
import { prisma } from '../lib/prisma';
import { conflict } from '../lib/errors';
import { UPLOAD_ROOT } from '../middleware/upload';
import { queueEmail } from './email';
import { accountDeletedEmail } from './email/templates';
import { forgetDocument } from './knowledge';
import { notify } from './notify';
import logger from '../lib/logger';

/** What deleting this account removes, shown before the user confirms. */
export async function deletionSummary(userId: number) {
  const [user, animals, flocks, expenses, documents, members, memberships, otherAdmins] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, farmName: true, name: true } }),
    prisma.animal.count({ where: { ownerId: userId } }),
    prisma.flock.count({ where: { ownerId: userId } }),
    prisma.expense.count({ where: { ownerId: userId } }),
    prisma.knowledgeDocument.count({ where: { ownerId: userId } }),
    prisma.teamMember.findMany({ where: { ownerId: userId }, select: { member: { select: { name: true } } } }),
    prisma.teamMember.findMany({ where: { memberId: userId }, select: { owner: { select: { name: true, farmName: true } } } }),
    prisma.user.count({ where: { role: 'ADMIN', isActive: true, id: { not: userId } } }),
  ]);
  return {
    farm: { animals, flocks, expenses, documents },
    hasFarmData: animals + flocks + expenses + documents > 0,
    /** People on your farm who will lose access. */
    teamMembers: members.map((m) => m.member.name),
    /** Farms you help on: you leave them, their records stay. */
    memberOf: memberships.map((m) => m.owner.farmName || `${m.owner.name}'s farm`),
    blocked: user.role === 'ADMIN' && otherAdmins === 0 ? 'You are the only admin. Make another user an admin first.' : null,
  };
}

const rmDir = (dir: string) => fs.rm(dir, { recursive: true, force: true }).catch((err) => logger.warn({ err, dir }, 'could not remove upload folder'));

/** Permanently deletes the account. The caller has already checked the password. */
export async function deleteAccount(userId: number) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.role === 'ADMIN') {
    const otherAdmins = await prisma.user.count({ where: { role: 'ADMIN', isActive: true, id: { not: userId } } });
    if (!otherAdmins) throw conflict('You are the only admin. Make another user an admin before deleting your account.');
  }

  const [animals, documents, members, memberships, otherFarmData] = await Promise.all([
    prisma.animal.findMany({ where: { ownerId: userId }, select: { id: true } }),
    prisma.knowledgeDocument.findMany({ where: { ownerId: userId }, select: { id: true } }),
    prisma.teamMember.findMany({ where: { ownerId: userId }, select: { memberId: true } }),
    prisma.teamMember.findMany({ where: { memberId: userId }, select: { ownerId: true } }),
    prisma.flock.count({ where: { ownerId: userId } }).then(async (n) => n + (await prisma.expense.count({ where: { ownerId: userId } }))),
  ]);
  const farmDeleted = animals.length + documents.length + otherFarmData > 0;

  await prisma.$transaction(async (tx) => {
    // Photos this user added to other farms' animals belong to those farms: keep them.
    await tx.$executeRaw`
      UPDATE photos p JOIN animals a ON a.id = p.animal_id
      SET p.uploaded_by = a.owner_id
      WHERE p.uploaded_by = ${userId} AND a.owner_id <> ${userId}`;
    // Everything else follows the foreign keys (cascade or set null).
    await tx.user.delete({ where: { id: userId } });
  });

  // Files on disk: this farm's animal photos and videos, receipts, item photos and guides.
  await Promise.all([
    ...animals.map((a) => rmDir(path.join(UPLOAD_ROOT, 'animals', String(a.id)))),
    rmDir(path.join(UPLOAD_ROOT, 'farm', String(userId))),
    rmDir(path.join(UPLOAD_ROOT, 'knowledge', String(userId))),
  ]);
  documents.forEach((d) => forgetDocument(d.id));

  // Tell the people affected. Failures here must not undo the deletion.
  const farm = user.farmName || `${user.name}'s farm`;
  await Promise.allSettled([
    ...members.map((m) =>
      notify({ userId: m.memberId, type: 'SYSTEM', title: `${farm} was closed`, body: `${user.name} deleted their account, so you no longer have access to ${farm}.` }),
    ),
    ...memberships.map((m) =>
      notify({ userId: m.ownerId, type: 'SYSTEM', title: `${user.name} left your team`, body: `${user.name} deleted their account. The records they entered on your farm are kept.` }),
    ),
    queueEmail({ to: user.email, ...accountDeletedEmail({ name: user.name, farmDeleted }) }),
  ]);
  logger.info({ userId, animals: animals.length, members: members.length }, 'account deleted');
  return { animals: animals.length, teamMembersNotified: members.length };
}
