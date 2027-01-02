/** The network campaigns one screen is sent: the ads LyneSign runs on it today. */

import type { Screen } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { logger } from "@/lib/logging";
import { stateCode } from "@/lib/places/us-states";
import { breakSettings } from "@/lib/platform/sponsors";
import { DOWNLOAD_URL_TTL_SECONDS } from "@/lib/player/manifest";
import { zonedNow } from "@/lib/player/schedule";
import { locationTimeZone } from "@/lib/player/screen-zone";
import { storage } from "@/lib/storage";
import type { NetworkPlan } from "./types";

/**
 * The plan for a screen, or null when no campaign is for it or its campaigns are
 * switched off. Its weather and trivia switches have no say. Never throws,
 * because the screen is waiting for its content.
 */
export async function networkPlanFor(
  screen: Pick<Screen, "id" | "organizationId" | "locationId" | "networkEnabled">,
  now: Date,
): Promise<NetworkPlan | null> {
  if (!screen.networkEnabled) return null;
  try {
    const location = await forOrg(screen.organizationId).location.findUnique({
      where: { id: screen.locationId },
    });
    if (!location) return null;
    const timeZone = await locationTimeZone(location);
    // A campaign's first and last day are days where the screen is.
    const today = new Date(`${zonedNow(now, timeZone).date}T00:00:00Z`);
    // Weather's rule: another country's region is no state, however it reads.
    const inUs = location.countryCode === null || location.countryCode === "US";
    const state = inUs ? stateCode(location.region) : null;

    const campaigns = await prisma.networkCampaign.findMany({
      where: {
        enabled: true,
        archivedAt: null,
        startsOn: { lte: today },
        endsOn: { gte: today },
        AND: [
          {
            OR: [{ allCustomers: true }, { organizationIds: { has: screen.organizationId } }],
          },
          { OR: [{ states: { isEmpty: true } }, ...(state ? [{ states: { has: state } }] : [])] },
        ],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        kind: true,
        endsOn: true,
        everyMinutes: true,
        mediaId: true,
        mediaKey: true,
      },
    });
    if (campaigns.length === 0) return null;

    const settings = await breakSettings();
    return {
      timeZone,
      everySeconds: settings.everyMinutes * 60,
      seconds: settings.seconds,
      ads: await Promise.all(
        campaigns.map(async ({ id, kind, endsOn, everyMinutes, mediaId, mediaKey }) => ({
          id,
          kind: kind === "VIDEO" ? ("VIDEO" as const) : ("IMAGE" as const),
          lastDay: endsOn.toISOString().slice(0, 10),
          everySeconds: everyMinutes * 60,
          media: {
            mediaId,
            url: await storage.createDownloadUrl(mediaKey, DOWNLOAD_URL_TTL_SECONDS),
          },
        })),
      ),
    };
  } catch (err) {
    logger.error({ err, screenId: screen.id }, "network campaigns failed");
    return null;
  }
}
