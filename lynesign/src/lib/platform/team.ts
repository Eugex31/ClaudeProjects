/**
 * LyneSign's own team: who is on it, and who is invited. Every exported function
 * calls `requirePlatform` before it touches the database. Their arguments arrive
 * through server actions, so none is trusted to have its declared type.
 */

import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import type { PlatformRole, Prisma, Role } from "@prisma/client";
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

/** An address invited into a customer's account on someone's behalf, and where it stands now. */
export type InvitedCustomer = {
  email: string;
  organizationId: string;
  organization: string;
  /** The access the address has now, if any. */
  role: Role | null;
  /** Whether an invitation to it can still be accepted. */
  pending: boolean;
  /** The invited account that invited it, or null if the person did themselves. */
  via: string | null;
};

/**
 * A support visit lets a Manager or an Owner invite any address into a customer's
 * account, one of their own included. Cancels the invitations of theirs still
 * open, in two statements: there is no limit on how many there can be.
 */
async function cancelCustomerInvitations(
  tx: Prisma.TransactionClient,
  actorId: string,
  userId: string,
): Promise<void> {
  const cancelled = await tx.$queryRaw<
    { id: string; organizationId: string; email: string; role: string }[]
  >`
    DELETE FROM "Invitation"
    WHERE "invitedByUserId" = ${userId} AND "acceptedAt" IS NULL
    RETURNING "id", "organizationId", "email", "role"::text AS "role"
  `;
  if (cancelled.length === 0) return;
  await tx.auditLog.createMany({
    data: cancelled.map(({ id, organizationId, email, role }) => ({
      organizationId,
      actorType: "USER" as const,
      actorId,
      action: "member.invite.cancel",
      targetType: "Invitation",
      targetId: id,
      metadata: { email, role },
    })),
  });
}

/**
 * Every address the person invited into a customer's account, and every address
 * those accounts went on to invite there, since one of their own can invite
 * another. Read from the log and from the invitations, as either can lack one.
 */
async function invitedCustomers(userId: string): Promise<InvitedCustomer[]> {
  type Entry = { organizationId: string; email: string; via: string | null };
  const found = new Map<string, Entry>();
  const keyOf = (organizationId: string, email: string) => `${organizationId} ${email}`;
  // Who to look at next. The person counts in every organization, an invited account only in its own.
  let senders: { id: string; organizationId: string | null; email: string | null }[] = [
    { id: userId, organizationId: null, email: null },
  ];

  while (senders.length > 0) {
    const ids = senders.map((sender) => sender.id);
    const [logged, rows] = await Promise.all([
      prisma.auditLog.findMany({
        where: { actorId: { in: ids }, action: "member.invite", organizationId: { not: null } },
        orderBy: { createdAt: "asc" },
        select: { actorId: true, organizationId: true, metadata: true },
      }),
      prisma.invitation.findMany({
        where: { invitedByUserId: { in: ids } },
        orderBy: { expiresAt: "asc" },
        select: { invitedByUserId: true, organizationId: true, email: true },
      }),
    ]);
    const sent = [
      ...logged.map(({ actorId, organizationId, metadata }) => ({
        by: actorId,
        organizationId: organizationId!,
        email: (metadata as { email?: unknown }).email,
      })),
      ...rows.map(({ invitedByUserId, organizationId, email }) => ({
        by: invitedByUserId,
        organizationId,
        email,
      })),
    ];

    const added: Entry[] = [];
    for (const { by, organizationId, email } of sent) {
      if (typeof email !== "string" || found.has(keyOf(organizationId, email))) continue;
      const sender = senders.find(
        (s) => s.id === by && (s.organizationId === null || s.organizationId === organizationId),
      );
      if (!sender) continue;
      const entry = { organizationId, email, via: sender.email };
      found.set(keyOf(organizationId, email), entry);
      added.push(entry);
    }
    if (added.length === 0) break;

    // No other filter beside `in`: Prisma can then split a list too long for one query.
    const accounts = await prisma.user.findMany({
      where: { email: { in: added.map((entry) => entry.email) } },
      select: { id: true, email: true },
    });
    const idOf = new Map(
      accounts.filter((account) => account.id !== userId).map((a) => [a.email, a.id]),
    );
    senders = added.flatMap(({ organizationId, email }) => {
      const id = idOf.get(email);
      return id ? [{ id, organizationId, email }] : [];
    });
  }

  const entries = [...found.values()];
  if (entries.length === 0) return [];
  const organizationIds = entries.map((entry) => entry.organizationId);
  const emails = entries.map((entry) => entry.email);
  const [organizations, memberships, open] = await Promise.all([
    prisma.organization.findMany({
      where: { id: { in: organizationIds } },
      select: { id: true, name: true },
    }),
    prisma.membership.findMany({
      where: { user: { email: { in: emails } } },
      select: { organizationId: true, role: true, user: { select: { email: true } } },
    }),
    prisma.invitation.findMany({
      where: {
        email: { in: emails },
        acceptedAt: null,
        expiresAt: { gt: new Date() },
        invitedBy: { platformRemovedAt: null },
      },
      select: { organizationId: true, email: true },
    }),
  ]);
  const names = new Map(organizations.map((org) => [org.id, org.name]));
  const roles = new Map(
    memberships.map((row) => [keyOf(row.organizationId, row.user.email), row.role]),
  );
  const pending = new Set(open.map((row) => keyOf(row.organizationId, row.email)));

  return entries.flatMap(({ organizationId, email, via }) => {
    const organization = names.get(organizationId);
    if (organization === undefined) return [];
    const key = keyOf(organizationId, email);
    const role = roles.get(key) ?? null;
    return [
      {
        email,
        organizationId,
        organization,
        role,
        pending: role === null && pending.has(key),
        via,
      },
    ];
  });
}

/** Who a team member, present or removed, invited into customer accounts. */
export async function listInvitedCustomers(
  userId: string,
): Promise<{ error?: string; invited?: InvitedCustomer[] }> {
  await requirePlatform("team.manage");
  if (typeof userId !== "string") return { error: NOT_ON_TEAM };
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { platformRole: true },
  });
  if (!user?.platformRole) return { error: NOT_ON_TEAM };
  return { invited: await invitedCustomers(userId) };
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
  removed: { userId: string; name: string | null; email: string }[];
}> {
  await requirePlatform("team.manage");
  const [users, invitations, gone] = await Promise.all([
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
    prisma.user.findMany({
      where: { platformRole: { not: null }, platformRemovedAt: { not: null } },
      orderBy: { platformRemovedAt: "desc" },
      select: { id: true, name: true, email: true },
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
    removed: gone.map(({ id, name, email }) => ({ userId: id, name, email })),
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
 * Removes a team member and every way back in: sessions, password, reset links,
 * invitations addressed to them and customer invitations they sent. Removing an
 * Owner cancels every open team invitation, as they have seen all the links.
 * Their record and role stay, so history still resolves. Answers who they had
 * invited into customer accounts, if anyone.
 */
export async function removeTeamMember(
  userId: string,
): Promise<{ error?: string; invited?: InvitedCustomer[] }> {
  const caller = await requirePlatform("team.manage");

  const result = await asOwner(caller.id, async (tx, ownerCount) => {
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
    await cancelCustomerInvitations(tx, caller.id, member.id);
    await record(tx, caller.id, "team.remove", "User", member.id, { role: member.role });
    return {};
  });
  if (result.error) return result;

  // Read once the removal is committed, so that no list, however long, can undo it.
  const invited = await invitedCustomers(userId);
  return invited.length > 0 ? { invited } : {};
}
