/**
 * Shared-herd access control.
 *
 * Every animal belongs to one owner (animals.owner_id). An owner can add team
 * members (team_members) who get a role on ALL of that owner's animals:
 *
 *   OWNER    view, edit, manage, team   (the account itself)
 *   MANAGER  view, edit, manage         add / delete animals
 *   EDITOR   view, edit                 edit animals, add/edit records, mark doses, photos
 *   VIEWER   view                       read only
 *
 * Permissions: view | edit | manage (create/delete animals) | team (invite, roles)
 *
 * Global ADMIN users are treated as OWNER everywhere.
 */
import type { TeamRole, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { notFound, forbidden } from '../lib/errors';

export type Permission = 'view' | 'edit' | 'manage' | 'team';
export type AccessRole = TeamRole | 'OWNER';
/** The authenticated caller (req.user). */
export type Actor = { id: number; role: UserRole };

const PERMS: Record<AccessRole, Permission[]> = {
  OWNER: ['view', 'edit', 'manage', 'team'],
  MANAGER: ['view', 'edit', 'manage'],
  EDITOR: ['view', 'edit'],
  VIEWER: ['view'],
};
const TEAM_ROLES = ['VIEWER', 'EDITOR', 'MANAGER'] as const satisfies readonly TeamRole[];

const can = (role: AccessRole | null | undefined, perm: Permission) => Boolean(role && PERMS[role]?.includes(perm));
const permissionsFor = (role: AccessRole | null | undefined): Permission[] => (role ? PERMS[role] : []);

/** Role `user` has on `ownerId`'s herd, or null. */
async function roleFor(user: Actor, ownerId: number): Promise<AccessRole | null> {
  if (user.id === ownerId || user.role === 'ADMIN') return 'OWNER';
  const m = await prisma.teamMember.findUnique({
    where: { ownerId_memberId: { ownerId, memberId: user.id } },
    select: { role: true },
  });
  return m?.role ?? null;
}

/** All herds the user can see: [{ ownerId, role }] with their own first. */
async function accessibleHerds(user: Actor): Promise<{ ownerId: number; role: AccessRole }[]> {
  const memberships = await prisma.teamMember.findMany({ where: { memberId: user.id }, select: { ownerId: true, role: true } });
  return [{ ownerId: user.id, role: 'OWNER' }, ...memberships];
}

/** Owner ids where the user holds `perm`. */
async function ownerIdsWith(user: Actor, perm: Permission = 'view') {
  return (await accessibleHerds(user)).filter((h) => can(h.role, perm)).map((h) => h.ownerId);
}

/** Map ownerId -> role, for decorating lists. */
async function roleMap(user: Actor) {
  return new Map((await accessibleHerds(user)).map((h) => [h.ownerId, h.role]));
}

/** Prisma `where` fragment for animals the user can view. ADMIN sees all. */
async function animalScope(user: Actor): Promise<{ ownerId?: { in: number[] } }> {
  if (user.role === 'ADMIN') return {};
  return { ownerId: { in: await ownerIdsWith(user, 'view') } };
}

const PERM_VERB: Record<Permission, string> = { view: 'view', edit: 'make changes to', manage: 'add or delete', team: 'manage the team of' };
const deniedMessage = (role: AccessRole | null, perm: Permission) =>
  `Your ${(role || 'current').toLowerCase()} role can't ${PERM_VERB[perm]} this animal`;

/**
 * Load an animal and check `perm`. Unknown or invisible animals are 404 (no id
 * leaking); visible but not permitted is 403.
 */
async function assertAnimalAccess(user: Actor, animalId: number | string, perm: Permission = 'view') {
  const animal = await prisma.animal.findUnique({ where: { id: Number(animalId) } });
  if (!animal) throw notFound('Animal');
  const role = await roleFor(user, animal.ownerId);
  if (!can(role, 'view')) throw notFound('Animal');
  if (!can(role, perm)) throw forbidden(deniedMessage(role, perm));
  return { animal, role: role as AccessRole };
}

/**
 * Which herd a farm-level request is about: ownerId (default: my own) after
 * checking `perm`. Invisible herds are 404, visible but not permitted is 403.
 */
async function resolveHerd(user: Actor, ownerId: number | null | undefined, perm: Permission = 'view') {
  const herdOwner = ownerId ?? user.id;
  const role = await roleFor(user, herdOwner);
  if (!role || !can(role, 'view')) throw notFound('Herd');
  if (!can(role, perm)) throw forbidden(`Your ${role.toLowerCase()} role can't ${PERM_VERB[perm]} this farm's records`);
  return { ownerId: herdOwner, role };
}

/** Everyone who should hear about an owner's animals: the owner + members. */
async function herdAudience(ownerId: number) {
  const members = await prisma.teamMember.findMany({ where: { ownerId }, select: { memberId: true } });
  return [ownerId, ...members.map((m) => m.memberId)];
}

export { PERMS, TEAM_ROLES, can, permissionsFor, roleFor, accessibleHerds, ownerIdsWith, roleMap, animalScope, assertAnimalAccess, herdAudience, deniedMessage, resolveHerd };
