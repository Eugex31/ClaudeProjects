/**
 * What a list of locations says about each one. The organization's own list and
 * the Admin's are both made from this, so they cannot disagree.
 */

import type { Location, Prisma } from "@prisma/client";

import { hoursSummary } from "@/lib/hours/summary";
import { parseWeek } from "@/lib/hours/week";
import { lookupPlace } from "@/lib/places";
import { isScreenOnline } from "@/lib/screens/status";

/** Every screen of the location, with what tells whether it is online. */
export const SUMMARY_SCREENS = {
  where: { archivedAt: null },
  orderBy: [{ name: "asc" }, { id: "asc" }],
  select: {
    id: true,
    name: true,
    deviceTokenHash: true,
    status: true,
    lastSeenAt: true,
    pollIntervalSeconds: true,
  },
} satisfies Prisma.Location$screensArgs;

export type ListedLocation = Prisma.LocationGetPayload<{ include: { screens: typeof SUMMARY_SCREENS } }>;

export type LocationSummary = {
  id: string;
  name: string;
  address: string;
  /** Why the location has no weather, or null when it has. */
  warning: string | null;
  timeZone: string;
  hours: string;
  /** Every screen: those online, those offline and those with no player. */
  screens: number;
  online: number;
  offline: number;
  unpaired: number;
};

/** The street, city, state and ZIP code on one line, or "" for none of them. */
function addressOf({ addressLine1, city, region, postalCode }: Location): string {
  const stateAndZip = [region, postalCode].filter(Boolean).join(" ");
  return [addressLine1, city, stateAndZip].filter(Boolean).join(", ");
}

function weatherProblem({ matchedPlace, city, region, countryCode }: Location): string | null {
  if (matchedPlace) return null;
  if (!city || !region) return "No weather: add a city and state";
  // A row saved before matching, or imported, is not looked up until a screen
  // there asks for weather.
  const inUs = countryCode === null || countryCode === "US";
  if (inUs && lookupPlace(city, region)) return null;
  return `No weather: ${city}, ${region} was not found. Try a nearby city`;
}

export function summarizeLocation(location: ListedLocation, now: Date): LocationSummary {
  const paired = location.screens.filter((screen) => screen.deviceTokenHash !== null);
  const online = paired.filter((screen) => isScreenOnline(screen, now.getTime())).length;
  return {
    id: location.id,
    name: location.name,
    address: addressOf(location) || "No address",
    warning: weatherProblem(location),
    timeZone: location.timeZone,
    hours: hoursSummary(parseWeek(location.hours)),
    screens: location.screens.length,
    online,
    offline: paired.length - online,
    unpaired: location.screens.length - paired.length,
  };
}
