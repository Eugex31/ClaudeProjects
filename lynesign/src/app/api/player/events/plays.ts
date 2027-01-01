/**
 * The breaks a screen says it showed with a sponsor on them, and its showings of
 * network campaigns, as the rows to keep.
 */

import type { Screen } from "@prisma/client";
import { prisma } from "@/lib/db/root";
import { forOrg } from "@/lib/db/tenant";
import { zonedNow } from "@/lib/player/schedule";
import { locationTimeZone } from "@/lib/player/screen-zone";
import type { PlaybackEventInput } from "@/lib/validation/analytics";

async function timeZoneOf(
  screen: Pick<Screen, "organizationId" | "locationId">,
): Promise<string> {
  const location = await forOrg(screen.organizationId).location.findUnique({
    where: { id: screen.locationId },
  });
  return location ? locationTimeZone(location) : "UTC";
}

/** The names a showing is kept under, and the zone its day is read in. */
async function placeOf(screen: Pick<Screen, "organizationId" | "locationId">) {
  const [location, organization] = await Promise.all([
    forOrg(screen.organizationId).location.findUnique({ where: { id: screen.locationId } }),
    prisma.organization.findUnique({
      where: { id: screen.organizationId },
      select: { name: true },
    }),
  ]);
  return {
    customer: organization?.name ?? "",
    location: location?.name ?? "",
    timeZone: location ? await locationTimeZone(location) : "UTC",
  };
}

/**
 * A `NetworkPlay` row for each event that names a network campaign there is. One
 * switched off or ended since still counts, as a sponsor does.
 */
export async function networkPlayRows(
  screen: Pick<Screen, "id" | "organizationId" | "locationId" | "name">,
  events: PlaybackEventInput[],
) {
  const ids = [...new Set(events.flatMap((e) => e.adId ?? []))];
  if (ids.length === 0) return [];

  const campaigns = await prisma.networkCampaign.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  const known = new Set(campaigns.map((campaign) => campaign.id));
  const { customer, location, timeZone } = await placeOf(screen);

  return events.flatMap(({ id, adId, airedAt, durationSeconds }) => {
    if (!adId || !known.has(adId)) return [];
    const at = new Date(airedAt);
    return {
      id,
      campaignId: adId,
      screenId: screen.id,
      customer,
      location,
      screen: screen.name,
      day: new Date(`${zonedNow(at, timeZone).date}T00:00:00Z`),
      airedAt: at,
      durationSeconds,
    };
  });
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
