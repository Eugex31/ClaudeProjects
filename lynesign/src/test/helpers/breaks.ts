/**
 * Fixtures for breaks: a location with weather already fetched, so that nothing
 * asks the weather service, and sponsors.
 */

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/root";

const WINTER_HAVEN = { latitude: 28.0222, longitude: -81.7329 };

/** A location matched to Winter Haven, FL, unless told otherwise. */
export function winterHaven(
  organizationId: string,
  over: Partial<Prisma.LocationUncheckedCreateInput> = {},
) {
  return prisma.location.create({
    data: {
      organizationId,
      name: "Front desk",
      city: "Winter Haven",
      region: "FL",
      countryCode: "US",
      matchedPlace: "Winter Haven, FL",
      ...WINTER_HAVEN,
      ...over,
    },
  });
}

/** A forecast for Winter Haven fetched at `fetchedAt`, which is then fresh. */
export async function seedForecast(fetchedAt: Date, timeZone = "America/New_York") {
  const key = `${WINTER_HAVEN.latitude.toFixed(4)},${WINTER_HAVEN.longitude.toFixed(4)}`;
  const data = {
    hours: [
      {
        at: "2026-12-28T13:00:00-05:00",
        date: "2026-12-28",
        label: "1 PM",
        temperature: 57,
        condition: "Mostly Cloudy",
        icon: "cloud",
      },
    ],
    days: [{ date: "2026-12-28", label: "Mon", high: 62, low: 47, icon: "partly" }],
  };
  await prisma.weatherForecast.upsert({
    where: { key },
    create: { key, timeZone, data, fetchedAt, attemptedAt: fetchedAt },
    update: { timeZone, data, fetchedAt, attemptedAt: fetchedAt },
  });
}

/** A sponsor shown everywhere, all the time, unless told otherwise. */
export function sponsor(over: Partial<Prisma.SponsorCreateInput> = {}) {
  const logoId = randomUUID().replaceAll("-", "");
  return prisma.sponsor.create({
    data: {
      name: "Acme Coffee",
      logoId,
      logoKey: `platform/sponsors/${logoId}.png`,
      startsOn: new Date("2000-01-01T00:00:00Z"),
      endsOn: new Date("2999-12-31T00:00:00Z"),
      states: [],
      ...over,
    },
  });
}

/** Forgets the platform-wide rows the breaks read. */
export async function clearBreaks() {
  await prisma.sponsor.deleteMany();
  await prisma.breakSettings.deleteMany();
  await prisma.weatherForecast.deleteMany();
}
