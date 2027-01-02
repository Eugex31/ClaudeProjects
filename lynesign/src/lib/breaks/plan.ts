/**
 * The breaks one screen is sent: how often, the weather card and who sponsors it.
 */

import type { Screen } from "@prisma/client";
import { forOrg } from "@/lib/db/tenant";
import { logger } from "@/lib/logging";
import { stateCode } from "@/lib/places/us-states";
import { activeSponsors, breakSettings } from "@/lib/platform/sponsors";
import { zonedNow } from "@/lib/player/schedule";
import { weatherFor } from "@/lib/weather/cache";
import { asBreakSponsor } from "./sponsor";
import type { BreakPlan } from "./types";

/**
 * The weather's break plan for a screen, or null when it gets none: its weather
 * is switched off, stopped for every screen, or there is none for its location. Never throws, because the screen
 * is waiting for its content. The caller decides whether the content has room
 * for breaks at all.
 */
export async function breakPlanFor(
  screen: Pick<Screen, "id" | "organizationId" | "locationId" | "breaksEnabled">,
  now: Date,
): Promise<BreakPlan | null> {
  if (!screen.breaksEnabled) return null;
  try {
    const settings = await breakSettings();
    if (!settings.weather) return null;
    const location = await forOrg(screen.organizationId).location.findUnique({
      where: { id: screen.locationId },
    });
    if (!location) return null;
    const weather = await weatherFor(location, now);
    if (!weather) return null;

    const state = stateCode(location.region);
    // A sponsor's first and last day are days where the screen is.
    const sponsors = await activeSponsors(state, zonedNow(now, weather.timeZone).date);

    return {
      everySeconds: settings.everyMinutes * 60,
      seconds: settings.seconds,
      card: weather.card,
      sponsors: await Promise.all(sponsors.map(asBreakSponsor)),
    };
  } catch (err) {
    logger.error({ err, screenId: screen.id }, "breaks failed");
    return null;
  }
}
