import { supportActorIds } from "@/lib/audit";
import { withOrgTransaction } from "@/lib/db/tenant";
import { getUsageSummary } from "@/lib/plan-limits";
import { isScreenOnline } from "@/lib/screens/status";

// Re-exported so existing `@/lib/dashboard` importers keep working. The
// implementation now lives in a database-free module that client components can
// import safely.
export { formatBytes } from "@/lib/format";
export { isScreenOnline };

/**
 * Aggregated landing-page data for one organization. Every org-scoped read runs
 * inside a single `withOrgTransaction`, so one dashboard load checks out one
 * pooled connection rather than one per query. `getUsageSummary` is separate: it
 * uses the root client with an explicit `organizationId` filter.
 */
export interface DashboardData {
  screens: { total: number; online: number; offline: number; unpaired: number };
  locations: number;
  members: number;
  usage: Awaited<ReturnType<typeof getUsageSummary>>;
  onboarding: {
    hasLocation: boolean;
    hasScreen: boolean;
    hasPairedScreen: boolean;
    hasTeammate: boolean;
  };
}

export interface RecentActivityItem {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  actorId: string | null;
  /** Done by a platform admin who is not a member of this organization. */
  bySupport: boolean;
  createdAt: Date;
}

export async function getDashboardData(organizationId: string): Promise<DashboardData> {
  // One transaction, one connection. Each `forOrg` call would open its own
  // interactive transaction; four of them in a Promise.all raced for the pool on
  // every dashboard load. The queries below share this one connection, so they
  // run sequentially on it rather than concurrently.
  const [tenant, usage] = await Promise.all([
    withOrgTransaction(organizationId, async (tx) => {
      const screens = await tx.screen.findMany({
        select: {
          status: true,
          lastSeenAt: true,
          pollIntervalSeconds: true,
          deviceTokenHash: true,
        },
      });
      const locations = await tx.location.count();
      const members = await tx.membership.count({ where: { status: "ACTIVE" } });
      return { screens, locations, members };
    }),
    getUsageSummary(organizationId),
  ]);
  const { screens, locations, members } = tenant;

  const nowMs = Date.now();
  let online = 0;
  let unpaired = 0;
  for (const screen of screens) {
    if (screen.status === "UNPAIRED" || screen.deviceTokenHash == null) unpaired += 1;
    if (isScreenOnline(screen, nowMs)) online += 1;
  }
  const total = screens.length;
  const offline = total - online;
  const hasPairedScreen = screens.some((screen) => screen.deviceTokenHash != null);

  return {
    screens: { total, online, offline, unpaired },
    locations,
    members,
    usage,
    onboarding: {
      hasLocation: locations > 0,
      hasScreen: total > 0,
      hasPairedScreen,
      hasTeammate: members > 1,
    },
  };
}

/** The organization's last ten audit entries, for the Activity page. */
export async function getRecentActivity(organizationId: string): Promise<RecentActivityItem[]> {
  const recent = await withOrgTransaction(organizationId, (tx) =>
    tx.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 10 }),
  );
  const support = await supportActorIds(
    organizationId,
    recent.flatMap((row) => (row.actorType === "USER" && row.actorId ? [row.actorId] : [])),
  );
  return recent.map((row) => ({
    id: row.id,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    actorId: row.actorId,
    bySupport: row.actorId !== null && support.has(row.actorId),
    createdAt: row.createdAt,
  }));
}
