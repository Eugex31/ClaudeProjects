/**
 * LyneSign's own team: who is on it, and who is invited. Every exported function
 * calls `requirePlatform` before it touches the database. Their arguments arrive
 * through server actions, so none is trusted to have its declared type.
 */

import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import type { PlatformRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { requirePlatform } from "@/lib/auth/context";
import { lockActiveOwners } from "@/lib/platform/lock";
import { queueMail } from "@/lib/email";
import { teamInvitationEmail } from "@/lib/email/templates";
import { PLATFORM_ROLE_LABELS } from "@/lib/platform/permissions";
import {
  ALREADY_ON_TEAM,
  CUSTOMER_ACCOUNT_EXISTS,
  INVITATION_INVALID,
  platformRoleSchema,
  teamInviteSchema,
} from "@/lib/validation/members";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const NOT_ON_TEAM = "That person is not on the team.";
const LAST_OWNER = "The platform needs at least one Owner.";

const inviteUrl = (token: string) => `${process.env.AUTH_URL}/team-invite/${token}`;

/**
 * Runs one change to the team in a transaction. The active Owners are locked
 * first, so changes happen one at a time and none counts on an Owner another is
 * taking away. The caller must still be one of them once the lock is held.
 */
async function asOwner<T>(
  callerId: string,
  change: (tx: Prisma.TransactionClient, ownerCount: number) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const owners = await lockActiveOwners(tx);
    if (!owners.some((owner) => owner.id === callerId)) notFound();
    return change(tx, owners.length);
  });
}

/** A platform entry, attached to no organization. */
async function record(
  tx: Prisma.TransactionClient,
  actorId: string,
  action: string,
  targetType: "PlatformInvitation" | "User",
  targetId: string,
  metadata: Prisma.InputJsonObject,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: null,
      actorType: "USER",
      actorId,
      action,
      targetType,
      targetId,
      metadata,
    },
  });
}

/** Deletes the open invitations matching `where`, all of them for `{}`, logging each. Answers how many. */
async function cancelOpen(
  tx: Prisma.TransactionClient,
  actorId: string,
  where: Prisma.PlatformInvitationWhereInput,
): Promise<number> {
  const open = await tx.platformInvitation.findMany({
    where: { ...where, acceptedAt: null },
    select: { id: true, email: true, role: true },
  });
  let cancelled = 0;
  for (const { id, email, role } of open) {
    // Still open: it can be accepted while this runs.
    const { count } = await tx.platformInvitation.deleteMany({ where: { id, acceptedAt: null } });
    if (count === 0) continue;
    await record(tx, actorId, "team.invite.cancel", "PlatformInvitation", id, { email, role });
    cancelled += 1;
  }
  return cancelled;
}

/** The person on the team with this id, or null. A removed person is not on it. */
async function findMember(tx: Prisma.TransactionClient, userId: string) {
  // Prisma drops an `undefined` filter, so an unchecked id could match anyone.
  if (typeof userId !== "string") return null;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, platformRole: true, platformRemovedAt: true },
  });
  if (!user?.platformRole || user.platformRemovedAt) return null;
  return { id: user.id, email: user.email, role: user.platformRole };
}

/**
 * A support visit lives in the visitor's cookie, so the server cannot see whether
 * one is in progress. It can see one the log never closed, and removal has just
 * ended it, so the customer's log gets the end.
 */
async function closeVisits(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const latest = await tx.auditLog.findMany({
    where: {
      actorId: userId,
      organizationId: { not: null },
      action: { in: ["support.open", "support.leave"] },
    },
    orderBy: { createdAt: "desc" },
    distinct: ["organizationId"],
    select: { organizationId: true, action: true },
  });
  for (const { organizationId, action } of latest) {
    if (action !== "support.open") continue;
    await tx.auditLog.create({
      data: {
        organizationId,
        actorType: "USER",
        actorId: userId,
        action: "support.leave",
        targetType: "Organization",
        targetId: organizationId,
      },
    });
  }
}

export async function listTeam(): Promise<{
  members: {
    userId: string;
    name: string | null;
    email: string;
    role: PlatformRole;
    joinedAt: Date;
  }[];
  invitations: {
    id: string;
    email: string;
    role: PlatformRole;
    url: string;
    expired: boolean;
  }[];
}> {
  await requirePlatform("team.manage");
  const [users, invitations] = await Promise.all([
    prisma.user.findMany({
      where: { platformRole: { not: null }, platformRemovedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, email: true, platformRole: true, createdAt: true },
    }),
    prisma.platformInvitation.findMany({
      where: { acceptedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, email: true, role: true, token: true, expiresAt: true },
    }),
  ]);
  const now = new Date();
  return {
    members: users.map(({ id, name, email, platformRole, createdAt }) => ({
      userId: id,
      name,
      email,
      role: platformRole!,
      joinedAt: createdAt,
    })),
    invitations: invitations.map(({ id, email, role, token, expiresAt }) => ({
      id,
      email,
      role,
      url: inviteUrl(token),
      expired: expiresAt <= now,
    })),
  };
}

/**
 * Invites someone to the team, or restores a removed person once they accept.
 * Inviting an address again replaces its link. An address with a customer account
 * is refused.
 */
export async function inviteTeamMember(
  email: string,
  role: PlatformRole,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("team.manage");
  const parsed = teamInviteSchema.safeParse({ email, role });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the invitation details." };
  }
  const invitee = parsed.data;
  const token = randomUUID();

  const result = await asOwner(caller.id, async (tx) => {
    const user = await tx.user.findUnique({
      where: { email: invitee.email },
      select: { platformRole: true, platformRemovedAt: true },
    });
    if (user && !user.platformRole) return { error: CUSTOMER_ACCOUNT_EXISTS };
    if (user && !user.platformRemovedAt) return { error: ALREADY_ON_TEAM };

    const link = {
      role: invitee.role,
      token,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      invitedByUserId: caller.id,
    };
    const open = await tx.platformInvitation.findFirst({
      where: { email: invitee.email, acceptedAt: null },
      select: { id: true },
    });
    const { id } = open
      ? await tx.platformInvitation.update({ where: { id: open.id }, data: link })
      : await tx.platformInvitation.create({ data: { email: invitee.email, ...link } });
    await record(tx, caller.id, "team.invite", "PlatformInvitation", id, invitee);
    return {};
  });
  if (result.error) return result;

  await queueMail({
    to: invitee.email,
    subject: "You have been invited to LyneSign",
    html: teamInvitationEmail(PLATFORM_ROLE_LABELS[invitee.role], inviteUrl(token)),
  });
  return {};
}

export async function cancelInvitation(id: string): Promise<{ error?: string }> {
  const caller = await requirePlatform("team.manage");
  if (typeof id !== "string") return { error: INVITATION_INVALID };
  return asOwner(caller.id, async (tx) =>
    (await cancelOpen(tx, caller.id, { id })) ? {} : { error: INVITATION_INVALID },
  );
}

/**
 * Gives a team member another role, from their next request. When an Owner stops
 * being one, every open invitation is cancelled: they have seen all the links.
 */
export async function changeTeamRole(
  userId: string,
  role: PlatformRole,
): Promise<{ error?: string }> {
  const caller = await requirePlatform("team.manage");
  const parsed = platformRoleSchema.safeParse(role);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const to = parsed.data;

  return asOwner(caller.id, async (tx, ownerCount) => {
    const member = await findMember(tx, userId);
    if (!member) return { error: NOT_ON_TEAM };
    if (member.role === to) return {};
    if (member.role === "OWNER" && ownerCount === 1) return { error: LAST_OWNER };

    await tx.user.update({ where: { id: member.id }, data: { platformRole: to } });
    if (member.role === "OWNER") await cancelOpen(tx, caller.id, {});
    await record(tx, caller.id, "team.role", "User", member.id, { from: member.role, to });
    return {};
  });
}

/**
 * Removes a team member and every way back in: sessions, password, reset links
 * and invitations addressed to them. Removing an Owner cancels every open
 * invitation, as they have seen all the links. Their record and role stay, so
 * history still resolves.
 */
export async function removeTeamMember(userId: string): Promise<{ error?: string }> {
  const caller = await requirePlatform("team.manage");

  return asOwner(caller.id, async (tx, ownerCount) => {
    const member = await findMember(tx, userId);
    if (!member) return { error: NOT_ON_TEAM };
    if (member.role === "OWNER" && ownerCount === 1) return { error: LAST_OWNER };
    if (member.id === caller.id) return { error: "You cannot remove yourself." };

    await tx.user.update({
      where: { id: member.id },
      data: { platformRemovedAt: new Date(), hashedPassword: null },
    });
    await tx.session.deleteMany({ where: { userId: member.id } });
    await tx.verificationToken.deleteMany({
      where: { identifier: `pwreset:${member.email.toLowerCase()}` },
    });
    await closeVisits(tx, member.id);
    await cancelOpen(
      tx,
      caller.id,
      member.role === "OWNER" ? {} : { email: member.email.toLowerCase() },
    );
    await record(tx, caller.id, "team.remove", "User", member.id, { role: member.role });
    return {};
  });
}
