/**
 * The breaks one screen is sent: how often, the weather card and who sponsors it.
 */

import type { Screen } from "@prisma/client";
import { forOrg } from "@/lib/db/tenant";
import { logger } from "@/lib/logging";
import { US_STATES } from "@/lib/places/us-states";
import { activeSponsors, breakSettings } from "@/lib/platform/sponsors";
import { DOWNLOAD_URL_TTL_SECONDS } from "@/lib/player/manifest";
import { zonedNow } from "@/lib/player/schedule";
import { storage } from "@/lib/storage";
import { weatherFor } from "@/lib/weather/cache";
import type { BreakPlan } from "./types";

/**
 * The break plan for a screen, or null when it gets no breaks: they are switched
 * off, or there is no weather for its location. Never throws, because the screen
 * is waiting for its content. The caller decides whether the content has room
 * for breaks at all.
 */
export async function breakPlanFor(
  screen: Pick<Screen, "id" | "organizationId" | "locationId" | "breaksEnabled">,
  now: Date,
): Promise<BreakPlan | null> {
  if (!screen.breaksEnabled) return null;
  try {
    const location = await forOrg(screen.organizationId).location.findUnique({
      where: { id: screen.locationId },
    });
    if (!location) return null;
    const weather = await weatherFor(location, now);
    if (!weather) return null;

    const region = location.region?.trim().toUpperCase();
    const state = US_STATES.find((s) => s.code === region)?.code ?? null;
    // A sponsor's first and last day are days where the screen is.
    const [settings, sponsors] = await Promise.all([
      breakSettings(),
      activeSponsors(state, zonedNow(now, weather.timeZone).date),
    ]);

    return {
      everySeconds: settings.everyMinutes * 60,
      seconds: settings.seconds,
      card: weather.card,
      sponsors: await Promise.all(
        sponsors.map(async ({ id, name, logoId, logoKey }) => ({
          id,
          name,
          logo: {
            mediaId: logoId,
            url: await storage.createDownloadUrl(logoKey, DOWNLOAD_URL_TTL_SECONDS),
          },
        })),
      ),
    };
  } catch (err) {
    logger.error({ err, screenId: screen.id }, "breaks failed");
    return null;
  }
}
