/**
 * What the team sees first about the fleet. What is down is worked out here as
 * well as by the worker, so the page is right when no worker is running.
 */

import { isDown, SILENT_MS } from "@/lib/alerts/down";
import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { ONLINE_WITHIN_MS } from "@/lib/devices/timing";
import { hoursOfScreen } from "@/lib/hours/of-screen";

const RECENT_MS = 7 * 24 * 60 * 60_000;

type Place = { customer: string; location: string; screen: string };
export type DownPi = Place & { deviceId: string; name: string; since: Date };
export type Outage = Place & {
  id: string;
  deviceId: string;
  name: string;
  startedAt: Date;
  endedAt: Date | null;
};
export type FleetDashboard = {
  online: number;
  /** On a screen, silent and not down: not yet 10 minutes, or outside its hours. */
  offline: number;
  down: number;
  inStock: number;
  downNow: DownPi[];
  outages: Outage[];
};

export async function fleetDashboard(now: Date = new Date()): Promise<FleetDashboard> {
  await requirePlatform("devices.view");

  const [devices, outages] = await Promise.all([
    prisma.device.findMany({
      where: { retiredAt: null },
      select: {
        id: true,
        serial: true,
        tag: true,
        lastSeenAt: true,
        screenId: true,
        outages: { where: { endedAt: null }, select: { startedAt: true, screenId: true } },
        screen: {
          select: {
            name: true,
            hours: true,
            location: { select: { name: true, hours: true, timeZone: true } },
            organization: { select: { name: true } },
          },
        },
      },
    }),
    prisma.deviceOutage.findMany({
      where: { OR: [{ endedAt: null }, { endedAt: { gte: new Date(now.getTime() - RECENT_MS) } }] },
      orderBy: { startedAt: "desc" },
      include: { device: { select: { serial: true, tag: true } } },
    }),
  ]);

  const downNow = devices
    .flatMap(({ id, serial, tag, lastSeenAt, screenId, screen, outages: [open] }) => {
      if (!screen || !lastSeenAt) return [];
      // An outage begun within the hours lasts past them, until the Pi is heard.
      const stillOut = !!open && open.screenId === screenId && lastSeenAt <= open.startedAt;
      const hours = hoursOfScreen(screen.hours, screen.location);
      if (!stillOut && !isDown({ lastSeenAt, hours }, now, SILENT_MS)) return [];
      return {
        deviceId: id,
        name: tag || serial,
        customer: screen.organization.name,
        location: screen.location.name,
        screen: screen.name,
        since: lastSeenAt,
      };
    })
    .sort((a, b) => a.since.getTime() - b.since.getTime());

  const heard = ({ lastSeenAt }: { lastSeenAt: Date | null }) =>
    !!lastSeenAt && now.getTime() - lastSeenAt.getTime() <= ONLINE_WITHIN_MS;
  const listed = new Set(downNow.map((pi) => pi.deviceId));

  return {
    online: devices.filter(heard).length,
    offline: devices.filter((d) => d.screen && !heard(d) && !listed.has(d.id)).length,
    down: downNow.length,
    inStock: devices.filter((d) => !d.screen).length,
    downNow,
    outages: outages.map(({ device, ...outage }) => ({
      ...outage,
      name: device.tag || device.serial,
    })),
  };
}
