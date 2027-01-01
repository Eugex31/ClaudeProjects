/**
 * The team's reports: its Pis, their outages, the sponsors' plays and the network
 * campaigns' plays. Each is for whoever may see the page it is downloaded from. Times are where the screen
 * is, and in UTC for a Pi with none.
 */

import { latestDay, reportRange } from "@/lib/analytics/range";
import { minutesOf } from "@/lib/analytics/shape";
import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { realTimeZone } from "@/lib/devices/timing";
import { listDevices } from "@/lib/platform/devices";
import { OUTAGE_COLUMNS, PI_COLUMNS } from "@/lib/platform/export-columns";
import { fleetDashboard } from "@/lib/platform/fleet-dashboard";
import { zonedNow } from "@/lib/player/schedule";

export type Report = {
  filename: string;
  headers: string[];
  rows: Array<Array<string | number | null>>;
};

const zoneOf = (timeZone: string | null | undefined) => realTimeZone(timeZone) ?? "UTC";

/** yyyy-mm-dd hh:mm, which a spreadsheet reads as a date. */
function timeIn(date: Date, zone: string): string {
  const { date: day, minute } = zonedNow(date, zone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${day} ${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

/** Today where it is latest among the screens, for a range nobody chose. */
export async function latestDayAnywhere(): Promise<string> {
  await requirePlatform("devices.view");
  const places = await prisma.location.findMany({
    distinct: ["timeZone"],
    select: { timeZone: true },
  });
  return latestDay(places.map((place) => place.timeZone));
}

/** The report with the columns asked for, in its own order; all of them if none is named. */
export function chooseColumns(report: Report, wanted: string[]): Report {
  const kept = report.headers.flatMap((header, i) => (wanted.includes(header) ? [i] : []));
  if (!kept.length) return report;
  return {
    filename: report.filename,
    headers: kept.map((i) => report.headers[i]),
    rows: report.rows.map((row) => kept.map((i) => row[i])),
  };
}

/** What the fleet reports can be narrowed to. */
export async function exportChoices(): Promise<{
  organizations: { id: string; name: string }[];
  pis: { id: string; name: string }[];
}> {
  await requirePlatform("devices.view");
  const [organizations, devices] = await Promise.all([
    prisma.organization.findMany({
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    }),
    prisma.device.findMany({ select: { id: true, serial: true, tag: true } }),
  ]);
  const pis = devices
    .map((pi) => ({ id: pi.id, name: pi.tag || pi.serial }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  return { organizations, pis };
}

/** Every Pi as it is now, or those of one organization or in one status. */
export async function deviceReport(
  only: { organizationId?: string | null; status?: string | null } = {},
  now: Date = new Date(),
): Promise<Report> {
  await requirePlatform("devices.view");
  const [devices, { downNow }, zones] = await Promise.all([
    listDevices({ organizationId: only.organizationId || undefined }),
    fleetDashboard(now),
    prisma.device.findMany({
      select: { id: true, screen: { select: { location: { select: { timeZone: true } } } } },
    }),
  ]);
  const down = new Set(downNow.map((pi) => pi.deviceId));
  const zoneById = new Map(zones.map((d) => [d.id, zoneOf(d.screen?.location.timeZone)]));

  const rows = devices
    .map((pi) => {
      const zone = zoneById.get(pi.id) ?? "UTC";
      let status = "Offline";
      if (pi.state === "retired") status = "Retired";
      else if (!pi.screen) status = "In stock";
      else if (down.has(pi.id)) status = "Down";
      else if (pi.state === "online") status = pi.asleep ? "Asleep" : "Online";
      return [
        pi.tag || pi.serial,
        status,
        pi.customer,
        pi.location,
        pi.screen,
        pi.lastSeenAt ? timeIn(pi.lastSeenAt, zone) : null,
        zone,
        pi.playerVersion,
      ];
    })
    .filter((row) => !only.status || row[1] === only.status)
    .sort((a, b) => String(a[0]).localeCompare(String(b[0]), "en", { numeric: true }));

  return {
    filename: `lynesign-pis-${now.toISOString().slice(0, 10)}.csv`,
    headers: PI_COLUMNS,
    rows,
  };
}

/** The outages that began on the days asked for, the first first. */
export async function outageReport(
  fromParam: string | null,
  toParam: string | null,
  only: { organizationId?: string | null; deviceId?: string | null } = {},
): Promise<Report> {
  await requirePlatform("devices.view");
  const { from, to, fromDay, toDay } = reportRange(fromParam, toParam, await latestDayAnywhere());
  // A day wider each way, for the time zones; the local day decides below.
  const DAY_MS = 86_400_000;
  const outages = await prisma.deviceOutage.findMany({
    where: {
      startedAt: { gte: new Date(from.getTime() - DAY_MS), lt: new Date(to.getTime() + DAY_MS) },
      ...(only.deviceId ? { deviceId: only.deviceId } : {}),
    },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
    include: { device: { select: { serial: true, tag: true } } },
  });
  const screens = await prisma.screen.findMany({
    where: { id: { in: outages.map((outage) => outage.screenId) } },
    select: { id: true, organizationId: true, location: { select: { timeZone: true } } },
  });
  // By the screen's organization: the name kept with the outage can have changed.
  const theirs = new Set(
    screens.filter((s) => s.organizationId === only.organizationId).map((s) => s.id),
  );
  const zoneById = new Map(screens.map((s) => [s.id, zoneOf(s.location.timeZone)]));

  const rows = outages.flatMap((outage) => {
    const zone = zoneById.get(outage.screenId) ?? "UTC";
    const day = zonedNow(outage.startedAt, zone).date;
    if (day < fromDay || day > toDay) return [];
    if (only.organizationId && !theirs.has(outage.screenId)) return [];
    const { startedAt, endedAt } = outage;
    return [
      [
        outage.device.tag || outage.device.serial,
        outage.customer,
        outage.location,
        outage.screen,
        timeIn(startedAt, zone),
        endedAt ? timeIn(endedAt, zone) : null,
        zone,
        endedAt ? Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000) : null,
      ],
    ];
  });

  return {
    filename: `lynesign-outages-${fromDay}-to-${toDay}.csv`,
    headers: OUTAGE_COLUMNS,
    rows,
  };
}

/** How often each sponsor was shown, by day and screen. */
export async function sponsorReport(
  fromParam: string | null,
  toParam: string | null,
): Promise<Report> {
  await requirePlatform("breaks.manage");
  const { fromDay, toDay } = reportRange(fromParam, toParam, await latestDayAnywhere());
  const counts = await prisma.sponsorPlay.groupBy({
    by: ["sponsorId", "day", "screenId"],
    where: { day: { gte: new Date(fromDay), lte: new Date(toDay) } },
    _count: { _all: true },
    _sum: { durationSeconds: true },
  });
  const [sponsors, screens] = await Promise.all([
    prisma.sponsor.findMany({ select: { id: true, name: true } }),
    prisma.screen.findMany({
      where: { id: { in: counts.map((count) => count.screenId) } },
      select: {
        id: true,
        name: true,
        location: { select: { name: true } },
        organization: { select: { name: true } },
      },
    }),
  ]);
  const sponsorById = new Map(sponsors.map((s) => [s.id, s.name]));
  const screenById = new Map(screens.map((s) => [s.id, s]));

  const rows = counts
    .map((count) => {
      const screen = screenById.get(count.screenId);
      return [
        sponsorById.get(count.sponsorId) ?? null,
        count.day.toISOString().slice(0, 10),
        screen?.organization.name ?? null,
        screen?.location.name ?? null,
        screen?.name ?? null,
        count._count._all,
        count._sum.durationSeconds ?? 0,
      ];
    })
    // By day, then as the row reads.
    .sort(
      (a, b) =>
        String(a[1]).localeCompare(String(b[1])) || a.join("\n").localeCompare(b.join("\n")),
    );

  return {
    filename: `lynesign-sponsor-plays-${fromDay}-to-${toDay}.csv`,
    headers: ["Sponsor", "Date", "Organization", "Location", "Screen", "Plays", "Seconds"],
    rows,
  };
}

/**
 * How often each network campaign was shown, by day and screen. Of one campaign,
 * with a total line, when `campaignId` names it.
 */
export async function networkReport(
  fromParam: string | null,
  toParam: string | null,
  campaignId?: string | null,
): Promise<Report> {
  await requirePlatform("network.manage");
  const { fromDay, toDay } = reportRange(fromParam, toParam, await latestDayAnywhere());
  // By the names kept with each showing: where it was shown, whatever the screen
  // is called or where it is now.
  const counts = await prisma.networkPlay.groupBy({
    by: ["campaignId", "day", "screenId", "customer", "location", "screen"],
    where: {
      day: { gte: new Date(fromDay), lte: new Date(toDay) },
      ...(campaignId ? { campaignId } : {}),
    },
    _count: { _all: true },
    _sum: { durationSeconds: true },
  });
  const campaigns = await prisma.networkCampaign.findMany({
    select: { id: true, name: true, advertiser: true },
  });
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));

  const rows = counts
    .map((count) => [
      count.day.toISOString().slice(0, 10),
      campaignById.get(count.campaignId)?.name ?? null,
      campaignById.get(count.campaignId)?.advertiser ?? null,
      count.customer,
      count.location,
      count.screen,
      count._count._all,
      minutesOf(count._sum.durationSeconds ?? 0),
    ])
    // By day, then as the row reads.
    .sort(
      (a, b) =>
        String(a[0]).localeCompare(String(b[0])) || a.join("\n").localeCompare(b.join("\n")),
    );
  if (campaignId) {
    const one = campaignById.get(campaignId);
    const plays = counts.reduce((sum, count) => sum + count._count._all, 0);
    const seconds = counts.reduce((sum, count) => sum + (count._sum.durationSeconds ?? 0), 0);
    const [name, advertiser] = [one?.name ?? null, one?.advertiser ?? null];
    rows.push(["Total", name, advertiser, null, null, null, plays, minutesOf(seconds)]);
  }

  return {
    filename: `lynesign-network-plays-${fromDay}-to-${toDay}.csv`,
    headers: [
      "Date",
      "Campaign",
      "Advertiser",
      "Organization",
      "Location",
      "Screen",
      "Plays",
      "Minutes",
    ],
    rows,
  };
}
