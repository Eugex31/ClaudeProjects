/**
 * What the map is drawn from, for the Admin's map and each organization's own.
 */

import type { Prisma } from "@prisma/client";
import { formatDistance } from "date-fns";

import type { forOrg } from "@/lib/db/tenant";
import type { MapLocation } from "@/lib/map/types";
import { isScreenOnline } from "@/lib/screens/status";

/** A location's screens with a player: one without is neither online nor offline. */
export const MAP_SCREENS = {
  where: { deviceTokenHash: { not: null } },
  orderBy: [{ name: "asc" }, { id: "asc" }],
  select: { id: true, name: true, status: true, lastSeenAt: true, pollIntervalSeconds: true },
} satisfies Prisma.Location$screensArgs;

type Located = Prisma.LocationGetPayload<{ include: { screens: typeof MAP_SCREENS } }>;

/** The street, city, state and ZIP code on one line, or "" for none of them. */
export function addressOf({
  addressLine1,
  city,
  region,
  postalCode,
}: Pick<Located, "addressLine1" | "city" | "region" | "postalCode">): string {
  const stateAndZip = [region, postalCode].filter(Boolean).join(" ");
  return [addressLine1, city, stateAndZip].filter(Boolean).join(", ");
}

export function toMapLocation(location: Located, now: Date): MapLocation {
  const screens = location.screens.map((screen) => ({
    id: screen.id,
    name: screen.name,
    online: isScreenOnline(screen, now.getTime()),
    lastSeen: screen.lastSeenAt
      ? formatDistance(screen.lastSeenAt, now, { addSuffix: true })
      : "never",
  }));
  const online = screens.filter((screen) => screen.online).length;
  return {
    id: location.id,
    name: location.name,
    address: addressOf(location),
    latitude: location.latitude,
    longitude: location.longitude,
    online,
    offline: screens.length - online,
    screens,
  };
}

/** One organization's own locations, read through its tenant facade. */
export async function listOrgMapLocations(
  db: ReturnType<typeof forOrg>,
  now: Date = new Date(),
): Promise<MapLocation[]> {
  const locations = await db.location.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    include: { screens: MAP_SCREENS },
  });
  return locations.map((location) => toMapLocation(location, now));
}
