/**
 * The platform admin's reads and writes across organizations. Every exported
 * function calls `requireSuperAdmin` before it touches the database. Their
 * arguments arrive through server actions, so none is trusted to have its
 * declared type.
 */

import { notFound } from "next/navigation";
import { PlanKey, type MembershipStatus, type Prisma, type Role } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { accessState, type AccessState } from "@/lib/access";
import { requireSuperAdmin } from "@/lib/auth/context";
import { isScreenOnline } from "@/lib/dashboard";

/** The plans an admin can put an organization on. */
export const PAID_PLANS = ["STARTER", "GROWTH", "ENTERPRISE"] as const;

export type AdminOrgRow = {
  id: string;
  name: string;
  createdAt: Date;
  planKey: PlanKey | null;
  planName: string | null;
  /** Why the account is free, or null when it pays. Never shown to the customer. */
  freeReason: string | null;
  access: AccessState;
  trialEndsAt: Date | null;
  screensOnline: number;
  screensTotal: number;
  users: number;
  storageUsedBytes: bigint;
  storageLimitBytes: bigint | null;
};

export type AdminOrgDetail = AdminOrgRow & {
  onTrial: boolean;
  /** Screens a player is paired with, the ones a block stops. */
  screensPaired: number;
  members: { email: string; name: string | null; role: Role; status: MembershipStatus }[];
};

/** Every organization, or one, newest first. Counted as `src/lib/plan-limits` counts them. */
async function loadRows(
  now: Date,
  organizationId?: string,
): Promise<{ row: AdminOrgRow; onTrial: boolean; screensPaired: number }[]> {
  const scope = organizationId ? { organizationId } : {};
  const [orgs, screens, members, media, trialPlan] = await Promise.all([
    prisma.organization.findMany({
      where: organizationId ? { id: organizationId } : {},
      orderBy: { createdAt: "desc" },
      include: { subscription: { include: { plan: true } } },
    }),
    prisma.screen.findMany({
      where: scope,
      select: {
        organizationId: true,
        status: true,
        lastSeenAt: true,
        pollIntervalSeconds: true,
        deviceTokenHash: true,
      },
    }),
    prisma.membership.groupBy({
      by: ["organizationId"],
      where: { ...scope, status: "ACTIVE" },
      _count: { _all: true },
    }),
    prisma.mediaAsset.groupBy({
      by: ["organizationId"],
      where: { ...scope, archivedAt: null, status: { in: ["READY", "UPLOADING"] } },
      _sum: { sizeBytes: true },
    }),
    prisma.plan.findUniqueOrThrow({ where: { key: PlanKey.TRIAL } }),
  ]);

  const screenCounts = new Map<string, { online: number; paired: number; total: number }>();
  for (const screen of screens) {
    const count = screenCounts.get(screen.organizationId) ?? { online: 0, paired: 0, total: 0 };
    count.total += 1;
    if (screen.deviceTokenHash !== null) count.paired += 1;
    if (isScreenOnline(screen, now.getTime())) count.online += 1;
    screenCounts.set(screen.organizationId, count);
  }
  const users = new Map(members.map((m) => [m.organizationId, m._count._all]));
  const storage = new Map(media.map((m) => [m.organizationId, m._sum.sizeBytes]));

  return orgs.map((org) => {
    const subscription = org.subscription;
    const row: AdminOrgRow = {
      id: org.id,
      name: org.name,
      createdAt: org.createdAt,
      planKey: subscription?.planKey ?? null,
      planName: subscription?.plan.name ?? null,
      freeReason: subscription?.freeReason ?? null,
      access: accessState(org, subscription, now),
      trialEndsAt: subscription?.trialEndsAt ?? null,
      screensOnline: screenCounts.get(org.id)?.online ?? 0,
      screensTotal: screenCounts.get(org.id)?.total ?? 0,
      users: users.get(org.id) ?? 0,
      // BigInt(0), not 0n: tsconfig target is ES2017 and rejects BigInt literals.
      storageUsedBytes: storage.get(org.id) ?? BigInt(0),
      // A null limit means unlimited, so the trial one applies only without a subscription.
      storageLimitBytes: (subscription?.plan ?? trialPlan).maxStorageBytes,
    };
    return {
      row,
      onTrial: subscription?.status === "TRIALING",
      screensPaired: screenCounts.get(org.id)?.paired ?? 0,
    };
  });
}

/**
 * The id of a stored organization, else not found. Prisma drops an `undefined`
 * filter, so an unchecked id could match every row.
 */
async function existingOrgId(id: string): Promise<string> {
  const org =
    typeof id === "string"
      ? await prisma.organization.findUnique({ where: { id }, select: { id: true } })
      : null;
  if (!org) notFound();
  return org.id;
}

/** The last instant (UTC) of a `YYYY-MM-DD` day, or null when that is not a real date. */
function endOfDay(value: string): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const end = new Date(`${value}T23:59:59.999Z`);
  // `Date` rolls 2027-02-31 over into March, so the day has to survive the round trip.
  return !Number.isNaN(end.getTime()) && end.toISOString().startsWith(value) ? end : null;
}

/**
 * Makes an admin's change and logs it against the organization, where its members
 * can see it, in one transaction: neither happens without the other. `change`
 * answers with the entry's details, or null when there was nothing to do, and
 * then nothing is logged.
 */
async function applyChange(
  adminId: string,
  organizationId: string,
  action: string,
  change: (tx: Prisma.TransactionClient) => Promise<Prisma.InputJsonObject | null>,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const metadata = await change(tx);
    if (!metadata) return false;
    await tx.auditLog.create({
      data: {
        organizationId,
        actorType: "USER",
        actorId: adminId,
        action,
        targetType: "Organization",
        targetId: organizationId,
        metadata,
      },
    });
    return true;
  });
}

export async function listOrganizations(now: Date = new Date()): Promise<AdminOrgRow[]> {
  await requireSuperAdmin();
  return (await loadRows(now)).map(({ row }) => row);
}

export async function getOrganization(id: string, now: Date = new Date()): Promise<AdminOrgDetail> {
  await requireSuperAdmin();
  const organizationId = await existingOrgId(id);
  const [[found], memberships] = await Promise.all([
    loadRows(now, organizationId),
    prisma.membership.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
      select: { role: true, status: true, user: { select: { email: true, name: true } } },
    }),
  ]);
  return {
    ...found.row,
    onTrial: found.onTrial,
    screensPaired: found.screensPaired,
    members: memberships.map(({ user, role, status }) => ({
      email: user.email,
      name: user.name,
      role,
      status,
    })),
  };
}

/**
 * Puts the organization on a paid plan, ending any trial. A `freeReason` makes the
 * account free, and null makes it a paying one.
 */
export async function changePlan(
  id: string,
  planKey: (typeof PAID_PLANS)[number],
  freeReason: string | null,
): Promise<{ error?: string }> {
  const admin = await requireSuperAdmin();
  const organizationId = await existingOrgId(id);
  if (!PAID_PLANS.includes(planKey)) return { error: "Choose Starter, Growth or Enterprise." };

  let reason: string | null = null;
  if (freeReason !== null) {
    reason = typeof freeReason === "string" ? freeReason.trim() : "";
    if (!reason) return { error: "Say why this account is free." };
    if (reason.length > 200) return { error: "Keep the reason to 200 characters or fewer." };
  }

  const paid = { planKey, status: "ACTIVE" as const, trialEndsAt: null, freeReason: reason };
  await applyChange(admin.id, organizationId, "platform.plan.change", async (tx) => {
    const previous = await tx.subscription.findUnique({
      where: { organizationId },
      select: { planKey: true, status: true, freeReason: true },
    });
    // The form opens on the stored values, so it can be saved with nothing changed.
    // Only a trial has an end date, so an ACTIVE subscription has none to clear.
    if (
      previous?.status === "ACTIVE" &&
      previous.planKey === planKey &&
      previous.freeReason === reason
    ) {
      return null;
    }
    await tx.subscription.upsert({
      where: { organizationId },
      create: { organizationId, ...paid },
      update: paid,
    });
    return {
      planKey,
      previousPlanKey: previous?.planKey ?? null,
      previousStatus: previous?.status ?? null,
      // Members can read their log entries, so no page of theirs may show this.
      free: reason !== null,
      freeReason: reason,
      previouslyFree: Boolean(previous?.freeReason),
    };
  });
  return {};
}

/**
 * Moves the trial end to the end of `endDate` (`YYYY-MM-DD`, UTC). A trial still
 * running is never shortened.
 */
export async function extendTrial(id: string, endDate: string): Promise<{ error?: string }> {
  const admin = await requireSuperAdmin();
  const organizationId = await existingOrgId(id);
  const trialEndsAt = endOfDay(endDate);
  if (!trialEndsAt || trialEndsAt <= new Date()) return { error: "Choose today or a later date." };

  const extended = await applyChange(admin.id, organizationId, "platform.trial.extend", async (tx) => {
    // The status and the current end are part of the write, so neither a plan change
    // nor a longer extension made in between can be undone by it. The new end is in
    // the future, so every ended trial passes.
    const { count } = await tx.subscription.updateMany({
      where: {
        organizationId,
        status: "TRIALING",
        OR: [{ trialEndsAt: null }, { trialEndsAt: { lte: trialEndsAt } }],
      },
      data: { trialEndsAt },
    });
    return count > 0 ? { trialEndsAt: endDate } : null;
  });
  if (extended) return {};

  const current = await prisma.subscription.findUnique({
    where: { organizationId },
    select: { status: true, trialEndsAt: true },
  });
  if (current?.status !== "TRIALING" || !current.trialEndsAt) {
    return { error: "This organization is not on trial." };
  }
  const until = current.trialEndsAt.toISOString().slice(0, 10);
  return { error: `The trial already runs until ${until} (UTC). Choose that date or a later one.` };
}

/** Suspending twice keeps the first date and logs once. */
export async function suspendOrganization(id: string): Promise<{ error?: string }> {
  const admin = await requireSuperAdmin();
  const organizationId = await existingOrgId(id);
  await applyChange(admin.id, organizationId, "platform.org.suspend", async (tx) => {
    const { count } = await tx.organization.updateMany({
      where: { id: organizationId, suspendedAt: null },
      data: { suspendedAt: new Date() },
    });
    return count > 0 ? {} : null;
  });
  return {};
}

export async function reactivateOrganization(id: string): Promise<{ error?: string }> {
  const admin = await requireSuperAdmin();
  const organizationId = await existingOrgId(id);
  await applyChange(admin.id, organizationId, "platform.org.reactivate", async (tx) => {
    const { count } = await tx.organization.updateMany({
      where: { id: organizationId, suspendedAt: { not: null } },
      data: { suspendedAt: null },
    });
    return count > 0 ? {} : null;
  });
  return {};
}
