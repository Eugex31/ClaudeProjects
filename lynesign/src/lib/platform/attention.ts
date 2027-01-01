/**
 * What is wrong with a Pi that is still talking to us. A silent one is on the
 * dashboard as down or offline, and nothing it last said is worth acting on.
 */

import type { Device } from "@prisma/client";

import { getAccessState } from "@/lib/access";
import { openThroughout } from "@/lib/alerts/down";
import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { installsNow, ONLINE_WITHIN_MS, realTimeZone } from "@/lib/devices/timing";
import type { DeviceReport } from "@/lib/devices/types";
import { hoursOfScreen } from "@/lib/hours/of-screen";
import { nowPlayingSchema } from "@/lib/validation/heartbeat";

const HOUR_MS = 60 * 60_000;
/** An update that has had a night to go in. */
const OVERDUE_MS = 24 * HOUR_MS;
const HOT_C = 80;
const LOW_BYTES = 1_000_000_000;
/** Under-voltage now, or since the Pi started, in `vcgencmd get_throttled`. */
const UNDER_VOLTAGE = 0x10001;

export type Attention = {
  deviceId: string;
  name: string;
  /** Null for a Pi in stock. */
  customer: string | null;
  location: string | null;
  problem: string;
  fix: string;
};

type Finding = { rank: number; problem: string; fix: string };

/** A canvas of words and clocks records no plays, so silence from one says nothing. */
function recordsPlays(nowPlaying: unknown): boolean {
  const said = nowPlayingSchema.safeParse(nowPlaying).data;
  return said?.source !== "canvas" && !said?.canvasId;
}

export async function needsAttention(now: Date = new Date()): Promise<Attention[]> {
  await requirePlatform("devices.view");

  const devices = await prisma.device.findMany({
    where: { retiredAt: null, lastSeenAt: { gte: new Date(now.getTime() - ONLINE_WITHIN_MS) } },
    include: {
      screen: {
        select: {
          id: true,
          organizationId: true,
          asleep: true,
          lowSpace: true,
          nowPlaying: true,
          hours: true,
          location: { select: { name: true, hours: true, timeZone: true } },
          organization: { select: { name: true } },
        },
      },
    },
  });

  const anHourAgo = new Date(now.getTime() - HOUR_MS);
  const [played, releases, sent] = await Promise.all([
    prisma.playbackEvent.groupBy({
      by: ["screenId"],
      where: {
        screenId: { in: devices.flatMap((d) => (d.screen ? [d.screen.id] : [])) },
        airedAt: { gte: anHourAgo },
      },
    }),
    prisma.release.findMany({
      where: { id: { in: devices.flatMap((d) => (d.releaseId ? [d.releaseId] : [])) } },
      select: { id: true, version: true },
    }),
    // The last release sent to each, to tell a rollback of it from an older one.
    prisma.auditLog.findMany({
      where: {
        organizationId: null,
        targetType: "Device",
        targetId: { in: devices.map((d) => d.id) },
        action: "device.release",
      },
      orderBy: [{ targetId: "asc" }, { createdAt: "desc" }, { id: "desc" }],
      distinct: ["targetId"],
      select: { targetId: true, metadata: true },
    }),
  ]);
  const playing = new Set(played.map((row) => row.screenId));
  // A suspended or lapsed customer's screens are sent nothing, on purpose.
  const quiet = devices.flatMap((d) =>
    d.screen && !playing.has(d.screen.id) ? [d.screen.organizationId] : [],
  );
  const blocked = new Set<string>();
  for (const id of new Set(quiet)) {
    if ((await getAccessState(id, now)) !== "active") blocked.add(id);
  }
  const versionOf = new Map(releases.map((release) => [release.id, release.version]));
  const lastSent = new Map(
    sent.map((row) => [row.targetId, (row.metadata as { version?: string } | null)?.version]),
  );

  function findings(device: (typeof devices)[number]): Finding[] {
    const { screen } = device;
    const report = device.report as DeviceReport | null;
    const found: Finding[] = [];
    const add = (rank: number, problem: string, fix: string) =>
      found.push({ rank, problem, fix });

    if (
      screen &&
      !screen.asleep &&
      !playing.has(screen.id) &&
      !blocked.has(screen.organizationId) &&
      recordsPlays(screen.nowPlaying)
    ) {
      const hours = hoursOfScreen(screen.hours, screen.location);
      // One that has just started, or just opened, has not had an hour to play.
      const due =
        (report?.uptimeSeconds ?? Infinity) >= HOUR_MS / 1000 &&
        device.enrolledAt <= anHourAgo &&
        (!hours || openThroughout(hours, now, HOUR_MS));
      if (due) add(1, "Nothing played for 1 hour", "Check its content, then restart the player");
    }
    if ((report?.throttled ?? 0) & UNDER_VOLTAGE) {
      add(2, "Power supply too weak", "Replace the power adapter");
    }
    if ((report?.temperatureC ?? 0) >= HOT_C) {
      add(3, `Running hot (${Math.round(report!.temperatureC!)}°C)`, "Move it somewhere with more air");
    }
    if (screen?.lowSpace || (report?.freeBytes ?? Infinity) < LOW_BYTES) {
      add(4, "Storage almost full", "Take unused content off its playlist");
    }
    // A TV in standby may not answer, and a Pi in stock need have none.
    if (screen && !screen.asleep && report && report.tv === null) {
      add(5, "No TV detected", "Check that the TV is on and the HDMI cable is in");
    }
    const update = updateFinding(device, report, screen);
    if (update) found.push(update);
    return found;
  }

  function updateFinding(
    device: Device,
    report: DeviceReport | null,
    screen: { location: { timeZone: string } } | null,
  ): Finding | null {
    const failed = report?.failedVersion;
    if (failed && lastSent.get(device.id) === failed) {
      return { rank: 6, problem: "Update failed", fix: "Send a newer release" };
    }
    const version = device.releaseId ? versionOf.get(device.releaseId) : undefined;
    if (!version || version === report?.playerVersion || version === failed) return null;
    if (installsNow(device, now)) return null;
    if (screen && !realTimeZone(screen.location.timeZone)) {
      return {
        rank: 7,
        problem: "Update waiting: no time zone",
        fix: "Set the ZIP code of its location",
      };
    }
    const { releaseOrderedAt } = device;
    if (!releaseOrderedAt || now.getTime() - releaseOrderedAt.getTime() < OVERDUE_MS) return null;
    return {
      rank: 8,
      problem: `Update ${version} not installed`,
      fix: "Send it again with Install now",
    };
  }

  return devices
    .flatMap((device) =>
      findings(device).map(({ rank, problem, fix }) => ({
        rank,
        row: {
          deviceId: device.id,
          name: device.tag || device.serial,
          customer: device.screen?.organization.name ?? null,
          location: device.screen?.location.name ?? null,
          problem,
          fix,
        },
      })),
    )
    .sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name))
    .map(({ row }) => row);
}
