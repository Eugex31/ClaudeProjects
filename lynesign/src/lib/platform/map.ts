/**
 * Every customer's locations for the Admin map, with how many screens are online.
 */

import { formatDistance } from "date-fns";

import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import type { MapLocation } from "@/lib/map/types";
import { isScreenOnline } from "@/lib/screens/status";

export async function listMapLocations(now: Date = new Date()): Promise<MapLocation[]> {
  await requirePlatform("devices.view");
  const locations = await prisma.location.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    include: {
      organization: { select: { name: true } },
      // A screen with no player is neither online nor offline.
      screens: {
        where: { deviceTokenHash: { not: null } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: { id: true, name: true, status: true, lastSeenAt: true, pollIntervalSeconds: true },
      },
    },
  });

  return locations.map((location) => {
    const screens = location.screens.map((screen) => ({
      id: screen.id,
      name: screen.name,
      online: isScreenOnline(screen, now.getTime()),
      lastSeen: screen.lastSeenAt
        ? formatDistance(screen.lastSeenAt, now, { addSuffix: true })
        : "never",
    }));
    const online = screens.filter((screen) => screen.online).length;
    const region = [location.region, location.postalCode].filter(Boolean).join(" ");
    return {
      id: location.id,
      name: location.name,
      customer: location.organization.name,
      address: [location.addressLine1, location.city, region].filter(Boolean).join(", "),
      latitude: location.latitude,
      longitude: location.longitude,
      online,
      offline: screens.length - online,
      screens,
    };
  });
}
