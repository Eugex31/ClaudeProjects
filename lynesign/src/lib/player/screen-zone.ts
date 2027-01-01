/** The time zone a screen's days are counted in. */

import type { Location } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { realTimeZone } from "@/lib/devices/timing";
import { forecastKey } from "@/lib/weather/cache";

/**
 * The zone its location's forecast gave, else the location's own, else UTC. A
 * location's zone is free text and may be no zone.
 */
export async function locationTimeZone(
  location: Pick<Location, "latitude" | "longitude" | "matchedPlace" | "timeZone">,
): Promise<string> {
  const { latitude, longitude, matchedPlace } = location;
  const forecast =
    matchedPlace && latitude !== null && longitude !== null
      ? await prisma.weatherForecast.findUnique({
          where: { key: forecastKey(latitude, longitude) },
          select: { timeZone: true },
        })
      : null;

  return realTimeZone(forecast?.timeZone) ?? realTimeZone(location.timeZone) ?? "UTC";
}
