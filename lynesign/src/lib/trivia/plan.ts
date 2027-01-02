/**
 * The trivia one screen is sent: the questions of the day, whether it shows
 * puzzles, and who sponsors them. It needs no weather, only a location to say
 * what day and which state it is.
 */

import type { Screen } from "@prisma/client";
import { asBreakSponsor } from "@/lib/breaks/sponsor";
import { forOrg } from "@/lib/db/tenant";
import { logger } from "@/lib/logging";
import { stateCode } from "@/lib/places/us-states";
import { activeSponsors, breakSettings } from "@/lib/platform/sponsors";
import { triviaForDay, triviaSettings } from "@/lib/platform/trivia";
import { zonedNow } from "@/lib/player/schedule";
import { locationTimeZone } from "@/lib/player/screen-zone";
import type { TriviaPlan } from "./types";

/**
 * Null when the screen gets no trivia: its trivia is switched off, or there are
 * no questions and puzzles are off. Never throws, because the screen is waiting for
 * its content.
 */
export async function triviaPlanFor(
  screen: Pick<Screen, "id" | "organizationId" | "locationId" | "triviaEnabled">,
  now: Date,
): Promise<TriviaPlan | null> {
  if (!screen.triviaEnabled) return null;
  try {
    const location = await forOrg(screen.organizationId).location.findUnique({
      where: { id: screen.locationId },
    });
    if (!location) return null;
    const timeZone = await locationTimeZone(location);
    const today = zonedNow(now, timeZone).date;
    const [questions, { spotDifference: spot }] = await Promise.all([
      triviaForDay(today),
      triviaSettings(),
    ]);
    if (questions.length === 0 && !spot) return null;

    const [settings, sponsors] = await Promise.all([
      breakSettings(),
      activeSponsors(stateCode(location.region), today),
    ]);
    return {
      everySeconds: settings.everyMinutes * 60,
      seconds: settings.seconds,
      timeZone,
      questions,
      spot,
      sponsors: await Promise.all(
        sponsors.map(async (sponsor) => ({
          ...(await asBreakSponsor(sponsor)),
          lastDay: sponsor.endsOn.toISOString().slice(0, 10),
        })),
      ),
    };
  } catch (err) {
    logger.error({ err, screenId: screen.id }, "trivia failed");
    return null;
  }
}
