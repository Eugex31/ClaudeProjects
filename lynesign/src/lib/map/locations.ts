/**
 * What the map is drawn from, for the Admin's map and each organization's own:
 * what the list says of each location, and where it is.
 */

import { formatDistance } from "date-fns";

import type { forOrg } from "@/lib/db/tenant";
import { SUMMARY_SCREENS, summarizeLocation, type ListedLocation } from "@/lib/locations/summary";
import type { MapLocation } from "@/lib/map/types";
import { isScreenOnline } from "@/lib/screens/status";

export function toMapLocation(location: ListedLocation, now: Date): MapLocation {
  return {
    ...summarizeLocation(location, now),
    latitude: location.latitude,
    longitude: location.longitude,
    // A screen with no player is neither online nor offline.
    players: location.screens
      .filter((screen) => screen.deviceTokenHash !== null)
      .map((screen) => ({
        id: screen.id,
        name: screen.name,
        online: isScreenOnline(screen, now.getTime()),
        lastSeen: screen.lastSeenAt
          ? formatDistance(screen.lastSeenAt, now, { addSuffix: true })
          : "never",
      })),
  };
}

/** One organization's own locations, read through its tenant facade. */
export async function listOrgMapLocations(
  db: ReturnType<typeof forOrg>,
  now: Date = new Date(),
): Promise<MapLocation[]> {
  const locations = await db.location.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    include: { screens: SUMMARY_SCREENS },
  });
  return locations.map((location) => toMapLocation(location, now));
}
