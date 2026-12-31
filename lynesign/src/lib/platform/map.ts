/**
 * Every customer's locations for the Admin's Locations and Map pages, with how
 * many screens are online.
 */

import { requirePlatform } from "@/lib/auth/context";
import { prisma } from "@/lib/db/root";
import { MAP_SCREENS, toMapLocation } from "@/lib/map/locations";
import type { MapLocation } from "@/lib/map/types";

export async function listMapLocations(now: Date = new Date()): Promise<MapLocation[]> {
  await requirePlatform("devices.view");
  const locations = await prisma.location.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    include: { organization: { select: { name: true } }, screens: MAP_SCREENS },
  });

  return locations.map((location) => ({
    ...toMapLocation(location, now),
    customer: location.organization.name,
  }));
}
