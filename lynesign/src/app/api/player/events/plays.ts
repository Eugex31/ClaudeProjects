/**
 * The breaks a screen says it showed with a sponsor on them, as the rows to keep.
 */

import type { Screen } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { zonedNow } from "@/lib/player/schedule";
import type { PlaybackEventInput } from "@/lib/validation/analytics";
import { forecastKey } from "@/lib/weather/cache";

/** The zone, if it is one that dates can be read in. */
function usable(timeZone: string | null | undefined): string | null {
  if (!timeZone) return null;
  try {
    zonedNow(new Date(), timeZone);
    return timeZone;
  } catch {
    return null;
  }
}

/**
 * The time zone a screen's days are counted in: the one its forecast gave, else
 * its location's, else UTC. A location's zone is free text and may be no zone.
 */
async function timeZoneOf(
  screen: Pick<Screen, "organizationId" | "locationId">,
): Promise<string> {
  const location = await forOrg(screen.organizationId).location.findUnique({
    where: { id: screen.locationId },
  });
  if (!location) return "UTC";

  const { latitude, longitude, matchedPlace } = location;
  const forecast =
    matchedPlace && latitude !== null && longitude !== null
      ? await prisma.weatherForecast.findUnique({
          where: { key: forecastKey(latitude, longitude) },
          select: { timeZone: true },
        })
      : null;

  return usable(forecast?.timeZone) ?? usable(location.timeZone) ?? "UTC";
}

/**
 * A `SponsorPlay` row for each event that names a sponsor there is. The others
 * are left out. A sponsor switched off or ended since still counts: the record
 * can be of a break shown before.
 */
export async function sponsorPlayRows(
  screen: Pick<Screen, "id" | "organizationId" | "locationId">,
  events: PlaybackEventInput[],
) {
  const ids = [...new Set(events.flatMap((e) => e.sponsorId ?? []))];
  if (ids.length === 0) return [];

  const sponsors = await prisma.sponsor.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  const known = new Set(sponsors.map((s) => s.id));
  const timeZone = await timeZoneOf(screen);

  return events.flatMap(({ id, sponsorId, airedAt, durationSeconds }) => {
    if (!sponsorId || !known.has(sponsorId)) return [];
    const at = new Date(airedAt);
    return {
      id,
      sponsorId,
      screenId: screen.id,
      day: new Date(`${zonedNow(at, timeZone).date}T00:00:00Z`),
      airedAt: at,
      durationSeconds,
    };
  });
}
